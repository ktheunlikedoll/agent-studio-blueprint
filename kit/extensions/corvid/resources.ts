/**
 * resources — corvid's compact resource summary + /corvid-resources detail.
 *
 * NEW (2026-12-16). ORACLE FINDING 2: ExtensionContext has NO resourceLoader
 * in pi 1.10.0 — there is no API that lists extensions/resources. The data
 * sources here are:
 *
 *   • skills + prompts: pi.getCommands() (SlashCommandInfo[], source:
 *     "extension" | "prompt" | "skill") — names + counts per source.
 *
 *   • extensions: DISK ENUMERATION of the extensions directories
 *     (extensions/*.ts|js files + extensions/<dir>/index.ts|js subdirectory
 *     extensions, node_modules skipped). corvid itself is ONE directory
 *     extension (its assets/scripts are not extensions). COUNTS MAY DRIFT
 *     ±1 from pi's own listing — pi also loads configured package
 *     extensions (settings "packages") and project-level dirs may overlap
 *     the user dir (deduplicated by name here). Acceptable for a status-line
 *     summary; documented per the merge spec.
 *
 *   • context files: fs checks of ~/.pi/agent/APPEND_SYSTEM.md and
 *     <cwd>/.pi/agent/APPEND_SYSTEM.md (also the SYSTEM.md variants).
 *
 * The COMPACT SUMMARY surfaces in the existing status line — applyIndicator
 * (indicator.ts) sets the "corvid" status to
 * `corvid: odin · N skills · N prompts · N ext`. /corvid-resources renders
 * the full detail listing (context file paths, full skill/prompt/extension
 * name lists) as ONE multi-line ctx.ui.notify — pi's status message renders
 * through pi-tui Text/wrapTextWithAnsi, which splits literal newlines, so a
 * single notify gives the whole listing without notification spam.
 */

import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** corvid's resource snapshot (names + counts; counts derive from names). */
export interface CorvidResources {
	skills: string[];
	prompts: string[];
	extensions: string[];
	contextFiles: string[];
}

/** Collect the resource snapshot fresh (cheap; called per status paint /
 * command). Every source degrades independently — a failing source yields an
 * empty list, never a thrown error. */
export function collectResources(pi: ExtensionAPI, cwd: string = process.cwd()): CorvidResources {
	const skills: string[] = [];
	const prompts: string[] = [];
	try {
		for (const cmd of pi.getCommands()) {
			if (cmd.source === "skill") skills.push(cmd.name);
			else if (cmd.source === "prompt") prompts.push(cmd.name);
		}
	} catch {
		// command listing unavailable (e.g. mock/host without the API) — empty counts
	}
	return {
		skills,
		prompts,
		extensions: enumerateExtensions(cwd),
		contextFiles: findContextFiles(cwd),
	};
}

/** Extension-directory enumeration (see the header for the drift caveat). */
function enumerateExtensions(cwd: string): string[] {
	const names = new Set<string>();
	// pi's own discovery order (core/extensions/loader.js): project-local
	// <cwd>/.pi/agent/extensions first, then the global agentDir/extensions.
	for (const dir of [`${cwd}/.pi/agent/extensions`, `${homedir()}/.pi/agent/extensions`]) {
		let entries;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			continue; // no such directory (e.g. no project-local extensions)
		}
		for (const entry of entries) {
			if (entry.name === "node_modules") continue;
			if ((entry.isFile() || entry.isSymbolicLink()) && /\.(ts|js)$/.test(entry.name)) {
				names.add(entry.name.replace(/\.(ts|js)$/, ""));
			} else if (entry.isDirectory()) {
				// subdirectory extension: index.ts/index.js entry (corvid is ONE
				// such extension — its assets/scripts/test tree is not counted)
				try {
					if (existsSync(`${dir}/${entry.name}/index.ts`) || existsSync(`${dir}/${entry.name}/index.js`)) {
						names.add(entry.name);
					}
				} catch {
					// unreadable directory — skip it, never throw from a status paint
				}
			}
		}
	}
	return [...names].sort();
}

/** APPEND_SYSTEM.md / SYSTEM.md context files (agent dir + project dir). */
function findContextFiles(cwd: string): string[] {
	const candidates = [
		`${homedir()}/.pi/agent/APPEND_SYSTEM.md`,
		`${homedir()}/.pi/agent/SYSTEM.md`,
		`${cwd}/.pi/agent/APPEND_SYSTEM.md`,
		`${cwd}/.pi/agent/SYSTEM.md`,
	];
	return candidates.filter((p) => existsSync(p));
}

/** The compact summary for the status line's "corvid" slot:
 * `corvid: odin · 75 skills · 14 prompts · 16 ext`. */
export function corvidStatusLine(pi: ExtensionAPI): string {
	const r = collectResources(pi);
	return `corvid: odin · ${r.skills.length} skills · ${r.prompts.length} prompts · ${r.extensions.length} ext`;
}

/** The full detail listing for /corvid-resources (multi-line; ONE notify). */
export function formatResourceDetail(r: CorvidResources): string {
	const lines: string[] = [];
	lines.push("corvid resources:");
	lines.push(`  context files (${r.contextFiles.length}):`);
	if (r.contextFiles.length === 0) lines.push("    (none found)");
	else for (const f of r.contextFiles) lines.push(`    ${f}`);
	lines.push(`  skills (${r.skills.length}):`);
	if (r.skills.length === 0) lines.push("    (none)");
	else {
		for (const s of r.skills) lines.push(`    ${s}`);
	}
	lines.push(`  prompts (${r.prompts.length}):`);
	if (r.prompts.length === 0) lines.push("    (none)");
	else {
		for (const p of r.prompts) lines.push(`    ${p}`);
	}
	lines.push(`  extensions (${r.extensions.length}):`);
	if (r.extensions.length === 0) lines.push("    (none)");
	else {
		for (const e of r.extensions) lines.push(`    ${e}`);
	}
	lines.push("(counts may drift ±1 from pi's internal listing — extensions are enumerated from disk; see corvid/resources.ts)");
	return lines.join("\n");
}
