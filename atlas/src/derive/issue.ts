// Shared helpers for the derive modules: issue construction, small predicates, stat without throwing.

import { statSync } from "node:fs";
import { CONFIG_BROKEN_CODES, type IssueCode, type Severity, type ValidationIssue } from "../shared/topology";

const ERROR_CODES = new Set<IssueCode>(CONFIG_BROKEN_CODES);

/** Build an issue. Error codes are the config-broken class by default; everything else is a
 * warning. An explicit severity wins — validate.ts downgrades some config-broken-class occurrences
 * to `info` when they are documented mechanisms, not breakage. */
export function issue(
  code: IssueCode,
  message: string,
  extra: { provenance?: string; identity?: string; reference?: string } = {},
  severity?: Severity,
): ValidationIssue {
  return { severity: severity ?? (ERROR_CODES.has(code) ? "error" : "warning"), code, message, ...extra };
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function errText(err: unknown): string {
  const code = (err as NodeJS.ErrnoException)?.code;
  return code ? `${code}` : "read error";
}

export function dedupe(values: string[]): string[] {
  return [...new Set(values)];
}

export function statOrNull(p: string) {
  try {
    return statSync(p);
  } catch {
    return null;
  }
}
