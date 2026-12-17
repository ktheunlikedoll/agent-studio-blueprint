#!/usr/bin/env python3
"""usage-report.py — per-session token/cost usage report (engine auditing).

Reads pi session transcripts (`~/.pi/agent/sessions/<cwd-slug>/<session>.jsonl`,
assistant `message.usage`) and subagent metadata (`*_meta.json` `usage`, top-level
`<cwd-slug>/subagent-artifacts/` filtered by parentSessionId, plus every nested
meta under `<cwd-slug>/<session-stem>/`).

Usage:
  usage-report.py                  current session ($PI_SESSION_FILE, else newest)
  usage-report.py PATH.jsonl       a specific session transcript
  usage-report.py --all            all sessions, aggregated by agent
  usage-report.py --json ...       machine-readable output

No network, no writes. Exit 0 on success (even when a session has no usage yet).
"""
from __future__ import annotations

import json
import os
import sys
from collections import defaultdict
from pathlib import Path

HOME = Path.home()
SESSIONS = HOME / ".pi" / "agent" / "sessions"


def _cost_total(u: dict) -> float:
    c = u.get("cost")
    if isinstance(c, dict):
        return float(c.get("total") or 0)
    if isinstance(c, (int, float)):
        return float(c)
    return 0.0


def add_usage(acc: dict, u: dict) -> None:
    acc["input"] += int(u.get("input") or 0)
    acc["output"] += int(u.get("output") or 0)
    acc["cacheRead"] += int(u.get("cacheRead") or 0)
    acc["cacheWrite"] += int(u.get("cacheWrite") or 0)
    acc["cost"] += _cost_total(u)
    acc["turns"] += int(u.get("turns") or 0)


def empty() -> dict:
    return {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "cost": 0.0, "turns": 0, "runs": 0}


def session_header(sess_path: Path) -> tuple[str, str]:
    """Return (session_id, cwd) from the JSONL header line."""
    sid, cwd = sess_path.name.rsplit("_", 1)[-1].removesuffix(".jsonl"), ""
    try:
        with open(sess_path, encoding="utf-8", errors="ignore") as fh:
            for line in fh:
                try:
                    r = json.loads(line)
                except Exception:
                    continue
                if r.get("type") == "session":
                    sid = r.get("id") or sid
                    cwd = r.get("cwd") or ""
                    break
                if r.get("message"):
                    break
    except OSError:
        pass
    return sid, cwd


def orchestrator_usage(sess_path: Path) -> dict:
    acc = empty()
    msgs = 0
    try:
        with open(sess_path, encoding="utf-8", errors="ignore") as fh:
            for line in fh:
                if '"usage"' not in line:
                    continue
                try:
                    r = json.loads(line)
                except Exception:
                    continue
                m = r.get("message")
                if isinstance(m, dict) and m.get("role") == "assistant" and isinstance(m.get("usage"), dict):
                    add_usage(acc, m["usage"])
                    msgs += 1
    except OSError:
        pass
    acc["turns"] = msgs
    acc["runs"] = 1 if msgs else 0
    return acc


def subagent_meta_files(sess_path: Path, sid: str) -> list[Path]:
    """Top-level artifacts filtered by parentSessionId + all nested session-stem metas."""
    slug_dir = sess_path.parent
    out: list[Path] = []
    top = slug_dir / "subagent-artifacts"
    if top.is_dir():
        for p in sorted(top.glob("*_meta.json")):
            try:
                m = json.loads(p.read_text(encoding="utf-8"))
            except Exception:
                continue
            if m.get("parentSessionId") == sid:
                out.append(p)
    stem_dir = slug_dir / sess_path.name.removesuffix(".jsonl")
    if stem_dir.is_dir():
        out.extend(sorted(stem_dir.rglob("*_meta.json")))
    return out


def read_meta_usage(p: Path, by_agent: dict, sessions_seen: set) -> None:
    try:
        m = json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return
    u = m.get("usage")
    if not isinstance(u, dict):
        return
    agent = m.get("agent") or "?"
    add_usage(by_agent[agent], u)
    by_agent[agent]["runs"] += 1
    sessions_seen.add(m.get("runId"))


def report_session(sess_path: Path) -> dict:
    sid, cwd = session_header(sess_path)
    orch = orchestrator_usage(sess_path)
    by_agent: dict[str, dict] = defaultdict(empty)
    seen: set = set()
    for p in subagent_meta_files(sess_path, sid):
        read_meta_usage(p, by_agent, seen)
    return {"file": str(sess_path), "id": sid, "cwd": cwd, "orchestrator": orch,
            "subagents": dict(by_agent)}


def fmt_tokens(n: int) -> str:
    if n >= 1_000_000:
        return f"{n/1_000_000:.1f}M"
    if n >= 1_000:
        return f"{n/1_000:.0f}k"
    return str(n)


def print_session(rep: dict) -> None:
    o = rep["orchestrator"]
    subs = rep["subagents"]
    sub_cost = sum(s["cost"] for s in subs.values())
    sub_runs = sum(s["runs"] for s in subs.values())
    tot = o["cost"] + sub_cost
    when = Path(rep["file"]).name[:20]
    print(f"usage — session {rep['id'][:8]} ({when}) {('· ' + rep['cwd']) if rep['cwd'] else ''}")
    print(f"  orchestrator  {o['turns']:>4} turns  ${o['cost']:8.4f}  "
          f"in {fmt_tokens(o['input'])} out {fmt_tokens(o['output'])} "
          f"cacheR {fmt_tokens(o['cacheRead'])}")
    for agent, s in sorted(subs.items(), key=lambda kv: -kv[1]["cost"]):
        print(f"  {agent:<26} {s['runs']:>2} run(s) {s['turns']:>4} turns  ${s['cost']:8.4f}  "
              f"in {fmt_tokens(s['input'])} out {fmt_tokens(s['output'])} "
              f"cacheR {fmt_tokens(s['cacheRead'])}")
    print(f"  TOTAL  ${tot:.4f}  ({o['cost']:.4f} orchestrator + {sub_cost:.4f} subagents; "
          f"{sub_runs} subagent run(s))")


def all_sessions() -> list[Path]:
    return sorted(SESSIONS.glob("*/*.jsonl"))


def main(argv: list[str]) -> int:
    args = [a for a in argv if not a.startswith("--")]
    flags = {a for a in argv if a.startswith("--")}
    as_json = "--json" in flags
    want_all = "--all" in flags

    if want_all:
        agg: dict[str, dict] = defaultdict(empty)
        sessions = all_sessions()
        n = 0
        for sp in sessions:
            rep = report_session(sp)
            n += 1
            add_usage(agg["orchestrator"], rep["orchestrator"])
            for agent, s in rep["subagents"].items():
                for k in ("input", "output", "cacheRead", "cacheWrite", "cost"):
                    agg[agent][k] += s[k]
                agg[agent]["runs"] += s["runs"]
                agg[agent]["turns"] += s["turns"]
        total = sum(v["cost"] for v in agg.values())
        if as_json:
            print(json.dumps({"sessions": n, "agents": dict(agg), "totalCost": total}, indent=1))
            return 0
        print(f"usage — all sessions ({n})")
        for agent, s in sorted(agg.items(), key=lambda kv: -kv[1]["cost"]):
            print(f"  {agent:<26} {s['runs']:>4} run(s) {s['turns']:>5} turns  ${s['cost']:8.2f}  "
                  f"in {fmt_tokens(s['input'])} out {fmt_tokens(s['output'])} "
                  f"cacheR {fmt_tokens(s['cacheRead'])}")
        print(f"  TOTAL  ${total:.2f}")
        return 0

    if args:
        sp = Path(args[0]).expanduser()
    else:
        env = os.environ.get("PI_SESSION_FILE")
        if env:
            sp = Path(env)
        else:
            cands = all_sessions()
            if not cands:
                print("usage-report: no sessions found", file=sys.stderr)
                return 1
            sp = max(cands, key=lambda p: p.stat().st_mtime)
    if not sp.exists():
        print(f"usage-report: no such file: {sp}", file=sys.stderr)
        return 1

    rep = report_session(sp)
    if as_json:
        print(json.dumps(rep, indent=1))
        return 0
    print_session(rep)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
