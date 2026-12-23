#!/usr/bin/env python3
"""openrouter-routing-check.py — 6-hourly drift check for the OpenRouter seat-model routing.

Implements Standing Policy #16 (APPEND_SYSTEM.md) as a deterministic recompute:

  1. eligibility (fail-closed): provider dataPolicy training=false, retainsPrompts=false,
     canPublish=false, safetyRetention=false (missing record = excluded); quantization at
     or above the quality floor (fp8 / mxfp8 / bf16 / fp16 / fp32 — 4-bit and "unknown"
     excluded); uptime_last_1d > 99 (incumbents: > 98.5, anti-flap grace); tier endpoints
     (flex / priority / spot / ultrafast ...) ARE eligible and are pinned by exact
     endpoint slug so the price paid is the price scored.
  2. rank by per-model real cost: weights = that model's own observed token mix from the
     session ledger (90-day window, message.usage); cache-aware (an endpoint without cache
     support pays the input price for cache-read tokens too); tier-aware (large-context
     price overrides applied at the model's p75 prompt size).
  3. up to the 10 cheapest eligible provider SLUGS (one endpoint per provider — the
     cheapest eligible endpoint), ordered cheapest first. The slug list becomes
     only = order = [exact endpoint slugs]; allow_fallbacks=false.
  4. metadata: cost = default endpoint's true tier-adjusted list rates ($/M, cacheWrite 0
     unless the provider prices it); maxTokens = min max_completion_tokens across the chain.

Compares the recomputed config to ~/.pi/agent/models.json. On drift: rewrites the model's
modelOverrides entry (pre-drift copy kept in state/openrouter-routing/) and notifies.
models.json is gitignored (provider keys inside) — no commit. On error (fetch/parse
failure, zero eligible providers): notifies and exits 2, leaving models.json untouched.

  --dry-run    report drift, change nothing, no notify
  --no-notify  apply as usual but skip the desktop notification (for tests)
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

AGENT = Path.home() / ".pi" / "agent"
MODELS = AGENT / "models.json"
AUTH = AGENT / "auth.json"
SESSIONS = AGENT / "sessions"
STATE = AGENT / "state" / "openrouter-routing"
LAST = STATE / "last.json"
HISTORY = STATE / "history.jsonl"

MAX_CHAIN = 10
UPTIME_MIN = 99.0
UPTIME_GRACE = 0.5          # incumbents only (rolling uptime sits on the 99 boundary)
QUANT_FLOOR = {"fp8", "mxfp8", "bf16", "fp16", "fp32"}
POLICY_KEYS = ("training", "retainsPrompts", "canPublish", "safetyRetention")
LEDGER_DAYS = 90


def notify(title: str, body: str, critical: bool = False) -> None:
    env = dict(os.environ)
    env.setdefault("DBUS_SESSION_BUS_ADDRESS", f"unix:path=/run/user/{os.getuid()}/bus")
    try:
        subprocess.run(
            ["notify-send", "--app-name=OpenRouter Routing",
             f"--urgency={'critical' if critical else 'normal'}", title, body],
            env=env, timeout=15, check=False,
        )
    except Exception:
        pass  # never let the notification path change the exit code


def http_get(url: str, key: str | None = None, tries: int = 3, timeout: int = 30) -> str:
    last = None
    for i in range(tries):
        try:
            headers = {"User-Agent": "Mozilla/5.0 (pi-agent routing check)"}
            if key:
                headers["Authorization"] = "Bearer " + key
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read().decode("utf-8", "replace")
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(2 * (i + 1))
    raise RuntimeError(f"GET {url} failed: {last}")


def fetch_endpoints(model: str, key: str) -> list[dict]:
    raw = http_get(f"https://openrouter.ai/api/v1/models/{model}/endpoints", key=key)
    data = json.loads(raw)
    eps = (data.get("data") or {}).get("endpoints")
    if not isinstance(eps, list) or not eps:
        raise RuntimeError(f"no endpoints returned for {model}")
    return eps


def _balanced_object(text: str, start: int) -> str | None:
    """Return the JSON object substring starting at the first '{' >= start."""
    i = text.find("{", start)
    if i < 0:
        return None
    depth, in_str, esc = 0, False, False
    for j in range(i, len(text)):
        ch = text[j]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return text[i:j + 1]
    return None


def fetch_data_policies(model: str) -> dict[str, dict]:
    """Provider slug -> dataPolicy, parsed from the providers page payload.

    The public API does not expose dataPolicy; the per-model /providers page embeds it
    in its RSC payload as escaped JSON. provider_info objects are balanced-JSON parsed
    (baseUrl may contain braces). Fail-closed: missing = absent; conflicting = absent.
    """
    html = http_get(f"https://openrouter.ai/{model}/providers")
    text = html.replace('\\"', '"')
    seen: dict[str, list[dict]] = {}
    for m in re.finditer(r'"provider_info":', text):
        blob = _balanced_object(text, m.end())
        if not blob:
            continue
        try:
            info = json.loads(blob)
        except Exception:  # noqa: BLE001
            continue
        slug = str(info.get("slug") or "").split("/")[0]
        dp = info.get("dataPolicy")
        if slug and isinstance(dp, dict):
            seen.setdefault(slug, []).append(dp)
    if not seen:
        raise RuntimeError(f"no dataPolicy found on providers page for {model}")
    out: dict[str, dict] = {}
    for slug, recs in seen.items():
        sigs = {tuple(r.get(k) for k in POLICY_KEYS) for r in recs}
        if len(sigs) == 1:
            out[slug] = {k: recs[0].get(k) for k in POLICY_KEYS}
        # conflicting records for one slug -> omit (fail-closed)
    return out


def ledger_mix() -> tuple[dict[str, dict], dict]:
    """Per-model token mix + prompt-size p75 from the session ledger (message.usage).

    Returns (per_model, overall). A mix is {win, wcr, wout, wcw, p75, turns}.
    """
    cutoff = time.time() - LEDGER_DAYS * 86400
    totals: dict[str, dict] = {}
    prompts: dict[str, list[int]] = {}
    for f in glob.glob(str(SESSIONS / "*" / "*.jsonl")):
        try:
            if os.path.getmtime(f) < cutoff:
                continue
        except OSError:
            continue
        try:
            fh = open(f, errors="ignore")
        except OSError:
            continue
        for line in fh:
            if '"usage"' not in line:
                continue
            try:
                d = json.loads(line)
            except Exception:  # noqa: BLE001
                continue
            m = d.get("message") or {}
            u = m.get("usage")
            if not isinstance(u, dict):
                continue
            model = m.get("model") or "unknown"
            c = totals.setdefault(model, {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "turns": 0})
            for k in ("input", "output", "cacheRead", "cacheWrite"):
                c[k] += int(u.get(k) or 0)
            c["turns"] += 1
            prompts.setdefault(model, []).append(int(u.get("input") or 0) + int(u.get("cacheRead") or 0))

    def mix_of(c: dict, pl: list[int]) -> dict:
        t = (c["input"] + c["cacheRead"] + c["output"] + c["cacheWrite"]) or 1
        pl = sorted(pl)
        p75 = pl[int(len(pl) * 0.75)] if pl else 0
        return {
            "win": c["input"] / t, "wcr": c["cacheRead"] / t,
            "wout": c["output"] / t, "wcw": c["cacheWrite"] / t,
            "p75": p75, "turns": c["turns"],
        }

    out = {m: mix_of(c, prompts.get(m, [])) for m, c in totals.items() if c["turns"] >= 50}
    grand = {k: sum(c[k] for c in totals.values()) for k in ("input", "output", "cacheRead", "cacheWrite", "turns")}
    all_prompts = [p for pl in prompts.values() for p in pl]
    return out, mix_of(grand, all_prompts)


def _discount(pricing: dict) -> float:
    try:
        d = float(pricing.get("discount") or 0.0)
    except (TypeError, ValueError):
        d = 0.0
    return min(max(d, 0.0), 0.999)


def list_rates(pricing: dict, prompt_tokens: int) -> dict[str, float]:
    """Per-token list rates with the discount removed and large-context tier applied."""
    tier = None
    for ov in pricing.get("overrides") or []:
        try:
            mt = int(ov.get("min_prompt_tokens") or 0)
        except (TypeError, ValueError):
            continue
        if prompt_tokens >= mt and (tier is None or mt > tier[0]):
            tier = (mt, ov)
    disc = _discount(pricing)
    out = {}
    for k in ("prompt", "completion", "input_cache_read", "input_cache_write"):
        v = tier[1].get(k) if tier and tier[1].get(k) is not None else pricing.get(k)
        try:
            v = float(v or 0.0)
        except (TypeError, ValueError):
            v = 0.0
        out[k] = v / (1.0 - disc)
    return out


def endpoint_cost_usd_per_m(e: dict, mix: dict) -> float:
    r = list_rates(e.get("pricing") or {}, int(mix.get("p75") or 0))
    win, wcr, wout, wcw = mix["win"], mix["wcr"], mix["wout"], mix["wcw"]
    caching = bool(e.get("supports_implicit_caching")) or r["input_cache_read"] > 0
    if caching:
        per_token = win * r["prompt"] + wcr * r["input_cache_read"] + wout * r["completion"] + wcw * r["input_cache_write"]
    else:
        # no cache: the cache-read share is billed at the full input price
        per_token = (win + wcr) * r["prompt"] + wout * r["completion"] + wcw * r["input_cache_write"]
    return per_token * 1e6


def endpoint_slug(e: dict) -> str:
    return str(e.get("tag") or "")


def base_slug(e: dict) -> str:
    tag = endpoint_slug(e)
    return tag.split("/")[0] if tag else str(e.get("provider_name") or "").lower().replace(" ", "-")


def evaluate(endpoints: list[dict], policies: dict[str, dict], mix: dict,
             incumbents: set[str]) -> tuple[list[dict], list[str]]:
    """Return (chain, notes). chain = cheapest eligible endpoint per provider, sorted."""
    # The quantization floor applies only where the model declares quantization variants
    # (open-weight models). A closed-weight model reports "unknown" on every endpoint and
    # the floor would empty the pool — there, every endpoint is the provider's own build.
    declared = any(str(e.get("quantization") or "unknown").lower() not in ("unknown", "") for e in endpoints)
    notes: list[str] = []
    if not declared:
        notes.append("quantization floor skipped: model declares no quantization variants")
    cands = []
    for e in endpoints:
        base = base_slug(e)
        dp = policies.get(base)
        if not dp or not all(dp.get(k) is False for k in POLICY_KEYS):
            continue
        q = str(e.get("quantization") or "unknown").lower()
        if declared and q not in QUANT_FLOOR:
            continue
        try:
            uptime = float(e.get("uptime_last_1d"))
        except (TypeError, ValueError):
            continue
        floor = UPTIME_MIN - UPTIME_GRACE if base in incumbents else UPTIME_MIN
        if uptime <= floor:
            continue
        tag = endpoint_slug(e)
        if not tag:
            continue
        cands.append({
            "slug": base, "tag": tag, "endpoint": e,
            "cost": endpoint_cost_usd_per_m(e, mix),
            "max_tokens": int(e.get("max_completion_tokens") or 0),
            "quant": q,
        })
    if not cands:
        return [], notes
    # one endpoint per provider: the cheapest eligible endpoint (pinned by exact slug)
    best: dict[str, dict] = {}
    for c in cands:
        cur = best.get(c["slug"])
        if cur is None or c["cost"] < cur["cost"] or (
                c["cost"] == cur["cost"] and c["max_tokens"] > cur["max_tokens"]):
            best[c["slug"]] = c
    chain = sorted(best.values(), key=lambda c: (c["cost"], c["slug"]))[:MAX_CHAIN]
    return chain, notes


def build_override(chain: list[dict], mix: dict) -> dict:
    slugs = [c["tag"] for c in chain]
    top = chain[0]
    r = list_rates(top["endpoint"].get("pricing") or {}, int(mix.get("p75") or 0))
    cost = {
        "input": round(r["prompt"] * 1e6, 6),
        "output": round(r["completion"] * 1e6, 6),
        "cacheRead": round(r["input_cache_read"] * 1e6, 6),
        "cacheWrite": round(r["input_cache_write"] * 1e6, 6),
    }
    # maxTokens comes from the DEFAULT endpoint, never the chain minimum: a low-cap
    # fallback (e.g. 32k) must not throttle the default provider. OpenRouter skips
    # endpoints that cannot serve the requested length.
    return {
        "maxTokens": top["max_tokens"] or None,
        "cost": cost,
        "compat": {"openRouterRouting": {"only": slugs, "order": slugs, "allow_fallbacks": False}},
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--no-notify", action="store_true")
    args = ap.parse_args()

    STATE.mkdir(parents=True, exist_ok=True)
    notify_allowed = not args.dry_run and not args.no_notify

    def fail(msg: str) -> int:
        ts = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        LAST.write_text(json.dumps({"ts": ts, "status": "error", "error": msg}, indent=1))
        with open(HISTORY, "a") as fh:
            fh.write(json.dumps({"ts": ts, "status": "error", "error": msg}) + "\n")
        if notify_allowed:
            notify("OpenRouter routing check FAILED", msg[:200], critical=True)
        print("ERROR:", msg, file=sys.stderr)
        return 2

    try:
        key = json.loads(AUTH.read_text())["openrouter"]["key"]
        cfg = json.loads(MODELS.read_text())
        overrides = cfg["providers"]["openrouter"]["modelOverrides"]
    except Exception as e:  # noqa: BLE001
        return fail(f"config/auth read: {e}")

    try:
        per_model_mix, overall_mix = ledger_mix()
    except Exception as e:  # noqa: BLE001
        return fail(f"ledger mix: {e}")

    wants, drift, errors = {}, {}, []
    for model, cur in overrides.items():
        try:
            eps = fetch_endpoints(model, key)
            policies = fetch_data_policies(model)
            mix = per_model_mix.get(model, overall_mix)
            cur_chain = (((cur or {}).get("compat") or {}).get("openRouterRouting") or {}).get("only") or []
            incumbents = {str(s).split("/")[0] for s in cur_chain}
            chain, notes = evaluate(eps, policies, mix, incumbents)
            if not chain:
                errors.append(f"{model}: zero eligible providers (fail-closed, no change)")
                continue
            want = build_override(chain, mix)
            cur_r = ((cur or {}).get("compat") or {}).get("openRouterRouting") or {}
            cur_only = cur_r.get("only")
            cur_cost = (cur or {}).get("cost") or {}
            changes = []
            if (cur_only != want["compat"]["openRouterRouting"]["only"]
                    or cur_r.get("order") != want["compat"]["openRouterRouting"]["order"]
                    or cur_r.get("allow_fallbacks") is not False):
                changes.append("chain")
            if cur_cost != want["cost"]:
                changes.append("cost")
            if (cur or {}).get("maxTokens") != want["maxTokens"]:
                changes.append("maxTokens")
            mix_s = f"mix in={mix['win']:.3f} cr={mix['wcr']:.3f} out={mix['wout']:.4f} cw={mix['wcw']:.4f} p75={mix['p75']}"
            if changes:
                drift[model] = {
                    "changes": changes,
                    "old_only": cur_only,
                    "new_only": want["compat"]["openRouterRouting"]["only"],
                    "old_cost": cur_cost,
                    "new_cost": want["cost"],
                    "old_maxTokens": (cur or {}).get("maxTokens"),
                    "new_maxTokens": want["maxTokens"],
                    "mix": mix_s, "notes": notes,
                }
                wants[model] = want
            print(f"{model}: {'DRIFT (' + ','.join(changes) + ')' if changes else 'ok'} [{mix_s}]")
        except Exception as e:  # noqa: BLE001
            errors.append(f"{model}: {e}")

    ts = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    if drift and not args.dry_run and not errors:
        backup = STATE / f"models.pre-drift-{ts.replace(':', '')}.json"
        backup.write_text(json.dumps(json.loads(MODELS.read_text()), indent=1))
        os.chmod(backup, 0o600)  # contains provider keys
        for model, want in wants.items():
            cur = overrides.get(model, {})
            new_entry = dict(cur or {})
            new_entry["maxTokens"] = want["maxTokens"]
            new_entry["cost"] = want["cost"]
            compat = dict(new_entry.get("compat") or {})
            compat["openRouterRouting"] = want["compat"]["openRouterRouting"]
            new_entry["compat"] = compat
            overrides[model] = new_entry
        MODELS.write_text(json.dumps(cfg, indent=1) + "\n")
        try:
            json.loads(MODELS.read_text())
        except Exception as e:  # noqa: BLE001
            errors.append(f"models.json post-write parse failed: {e}")

    if errors:
        status = "error"
    elif drift and not args.dry_run:
        status = "drift-applied"
    elif drift:
        status = "drift-dry-run"
    else:
        status = "ok"

    rec = {"ts": ts, "status": status, "models": list(overrides.keys()), "drift": drift, "errors": errors}
    LAST.write_text(json.dumps(rec, indent=1))
    with open(HISTORY, "a") as fh:
        fh.write(json.dumps(rec) + "\n")

    if notify_allowed:
        if drift and not errors:
            lines = [f"{m}: {','.join(d['changes'])} | {d['old_only']} -> {d['new_only']}"
                     for m, d in drift.items()]
            notify("OpenRouter routing updated", "\n".join(lines)[:400], critical=False)
        elif drift and errors:
            notify("OpenRouter routing updated with errors", "; ".join(errors)[:300], critical=True)
        elif errors:
            notify("OpenRouter routing check FAILED", "; ".join(errors)[:300], critical=True)

    if errors:
        for e in errors:
            print("ERROR:", e, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
