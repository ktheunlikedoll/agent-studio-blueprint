// settings.json → subagents.agentOverrides. Overrides apply to builtins (LOCKED override rule);
// the custom-agent collision check lives in validate.ts, which classifies bare-name keys by
// whether the row is disabled-only (documented builtin mechanism) or carries effective fields.
// For that classification every raw key other than `disabled` is captured in otherKeys.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { codeCompare, type UnreadableEntry, type ValidationIssue } from "../shared/topology";
import { dedupe, errText, isPlainObject, issue } from "./issue";

export const SETTINGS_FILE = "settings.json";

export interface OverrideRaw {
  key: string;
  provenance: string;
  /** Row is not a JSON object (model-sync skips it). */
  malformed: boolean;
  disabled: boolean;
  /** Non-empty string model, or null. model-sync rows need a model. */
  model: string | null;
  /** String form of `thinking`, or null when absent. */
  thinking: string | null;
  skills: string[];
  /** Raw row keys other than `disabled`, sorted. Empty ⇒ the row only toggles `disabled`.
   * Any key here (model, thinking, skills, tools, systemPrompt, description, defaultContext, …)
   * is an effective field when the key names a custom agent. Malformed rows: []. */
  otherKeys: string[];
}

export interface SettingsScan {
  present: boolean;
  ok: boolean;
  overrides: OverrideRaw[];
}

export function readSettings(home: string, unreadable: UnreadableEntry[], issues: ValidationIssue[]): SettingsScan {
  const abs = join(home, SETTINGS_FILE);
  const result: SettingsScan = { present: existsSync(abs), ok: true, overrides: [] };
  if (!result.present) return result;

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(abs, "utf8"));
  } catch (err) {
    result.ok = false;
    const reason = err instanceof SyntaxError ? "invalid JSON" : `read failed (${errText(err)})`;
    unreadable.push({ provenance: SETTINGS_FILE, reason, packageHint: null });
    issues.push(issue("unreadable-file", `${SETTINGS_FILE}: ${reason}`, { provenance: SETTINGS_FILE }));
    return result;
  }

  const subagents = isPlainObject(parsed) ? parsed.subagents : undefined;
  const table = isPlainObject(subagents) ? subagents.agentOverrides : undefined;
  if (table !== undefined && !isPlainObject(table)) {
    issues.push(issue("override-malformed", "subagents.agentOverrides is not an object", { provenance: `${SETTINGS_FILE}:subagents.agentOverrides` }));
  } else if (isPlainObject(table)) {
    for (const key of Object.keys(table).sort(codeCompare)) {
      result.overrides.push(readOverride(key, table[key], issues));
    }
  }
  return result;
}

function readOverride(key: string, raw: unknown, issues: ValidationIssue[]): OverrideRaw {
  const provenance = `${SETTINGS_FILE}:subagents.agentOverrides.${key}`;
  if (!isPlainObject(raw)) {
    issues.push(issue("override-malformed", `override row '${key}' is not an object (ignored)`, { provenance }));
    return { key, provenance, malformed: true, disabled: false, model: null, thinking: null, skills: [], otherKeys: [] };
  }
  const model = typeof raw.model === "string" && raw.model.length > 0 ? raw.model : null;
  const thinking = raw.thinking === undefined || raw.thinking === null ? null : String(raw.thinking);
  const skills = Array.isArray(raw.skills)
    ? dedupe(raw.skills.filter((s): s is string => typeof s === "string" && s.length > 0))
    : [];
  const otherKeys = Object.keys(raw).filter((k) => k !== "disabled").sort(codeCompare);
  return { key, provenance, malformed: false, disabled: Boolean(raw.disabled), model, thinking, skills, otherKeys };
}
