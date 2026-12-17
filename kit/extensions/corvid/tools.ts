/**
 * tools — rounded, filled tool boxes for read/write/edit/bash (glass-ui).
 *
 * Re-registers the four built-in file/command tools with custom renderers:
 * every tool call renders as a rounded "chip" (filled pill, rounded corners)
 * and every result as a rounded glass panel. Behavior is untouched — only
 * rendering is overridden.
 *
 * Style follows the "glass" theme tokens (accent, toolPendingBg,
 * toolSuccessBg, toolErrorBg, border), so it adapts if the theme changes.
 *
 * Moved verbatim from the pre-merge extensions/glass-ui.ts (2026-12-16
 * directory-extension merge — glass-editor/glass-motion/glass-ui are now
 * part of the corvid directory extension). Run /reload to apply extension
 * changes.
 */

import type { Component } from "@earendil-works/pi-tui";
import {
	Text,
	truncateToWidth,
	visibleWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type {
	BashToolDetails,
	EditToolDetails,
	ExtensionAPI,
	ReadToolDetails,
} from "@earendil-works/pi-coding-agent";
import {
	createBashToolDefinition,
	createEditToolDefinition,
	createReadToolDefinition,
	createWriteToolDefinition,
} from "@earendil-works/pi-coding-agent";

// ---------- style plumbing ----------

interface Style {
	bg: (s: string) => string;
	border: (s: string) => string;
}

type ThemeLike = {
	fg: (token: string, text: string) => string;
	bg: (token: string, text: string) => string;
	bold: (text: string) => string;
};

function safeWrap(fn: (s: string) => string): (s: string) => string & { failed?: boolean } {
	// a VALID token can still throw while a theme hot-reload is mid-swap;
	// styling must degrade to plain text, never crash the TUI. The failed
	// flag lets GlassBox skip caching a degraded render so it retries later.
	const wrap = ((s: string) => {
		try {
			return fn(s);
		} catch {
			(wrap as any).failed = true;
			return s;
		}
	}) as ((s: string) => string) & { failed?: boolean };
	return wrap;
}

function styleFor(theme: ThemeLike, bgToken: string): Style {
	// fall back defensively — an unknown/undefined token kills the whole TUI
	const token = bgToken ?? "toolPendingBg";
	return {
		bg: safeWrap((s) => theme.bg(token, s)),
		border: safeWrap((s) => theme.fg("border", s)),
	};
}

// ---------- rounded box component ----------

/**
 * Draws content inside a rounded frame:
 *
 *   ╭──────────────────╮
 *   │ content line     │
 *   ╰──────────────────╯
 *
 * Content lines may contain ANSI styling. They are wrapped to the available
 * width and the interior is padded with the background fill. `fit` sizes the
 * box to its widest line instead of the full terminal width.
 */
class GlassBox implements Component {
	private lines: string[] = [];
	private style: Style;
	private padX: number;
	private fit: boolean;
	private cache?: { width: number; out: readonly string[] };

	constructor(style: Style, padX = 1, fit = true) {
		this.style = style;
		this.padX = Math.max(0, padX);
		this.fit = fit;
	}

	setStyle(style: Style): void {
		this.style = style;
		this.cache = undefined;
	}

	setLines(lines: string[]): void {
		this.lines = lines;
		this.cache = undefined;
	}

	invalidate(): void {
		this.cache = undefined;
	}

	render(width: number): readonly string[] {
		if (width < 10) {
			return [truncateToWidth(this.lines.join(" · "), width)];
		}
		if (this.cache && this.cache.width === width) return this.cache.out;

		const border = this.style.border;
		const bg = this.style.bg;
		const innerW = width - 2;
		const contentW = Math.max(1, innerW - this.padX * 2);

		// wrap content to the content width, clamping pathological lines
		const rows: string[] = [];
		for (const line of this.lines) {
			const parts = wrapTextWithAnsi(line, contentW);
			for (const part of parts) rows.push(truncateToWidth(part, contentW));
		}
		if (rows.length === 0) rows.push("");

		const widest = Math.max(...rows.map((r) => visibleWidth(r)));
		const boxW = this.fit
			? Math.min(width, widest + this.padX * 2 + 2)
			: width;
		const fill = boxW - 2 - this.padX * 2;

		const out: string[] = [];
		out.push(bg(border("╭" + "─".repeat(boxW - 2) + "╮")));
		for (const row of rows) {
			const pad = " ".repeat(Math.max(0, fill - visibleWidth(row)));
			const inner = " ".repeat(this.padX) + row + pad + " ".repeat(this.padX);
			out.push(bg(border("│") + inner + border("│")));
		}
		out.push(bg(border("╰" + "─".repeat(boxW - 2) + "╯")));

		// a degraded render (theme throw mid-frame) must not be cached —
		// drop the cache so the next render retries full styling
		if ((bg as any).failed || (border as any).failed) {
			(bg as any).failed = false;
			(border as any).failed = false;
		} else {
			this.cache = { width, out };
		}
		return out;
	}
}

// ---------- shared render helpers ----------

function getBox(
	context: { lastComponent?: unknown },
	theme: ThemeLike,
	bgToken: string,
	padX: number,
): GlassBox {
	const style = styleFor(theme, bgToken);
	const existing = context.lastComponent as GlassBox | undefined;
	if (existing instanceof GlassBox) {
		existing.setStyle(style);
		return existing;
	}
	return new GlassBox(style, padX, true);
}

function chipLines(
	theme: ThemeLike,
	label: string,
	detail: string,
	glyph: string,
): string[] {
	let content = theme.fg("accent", glyph + " ");
	content += theme.fg("toolTitle", theme.bold(label));
	if (detail) content += theme.fg("muted", "  " + detail);
	return [content];
}

function truncDetail(s: string, max = 64): string {
	const clean = s.replace(/\s+/g, " ").trim();
	return clean.length > max ? clean.slice(0, max - 1) + "…" : clean;
}

const MAX_EXPANDED_LINES = 15;

// ---------- the tool chip registration ----------

export function registerToolChips(pi: ExtensionAPI): void {
	const cwd = process.cwd();

	// --- read ---
	const originalRead = createReadToolDefinition(cwd);
	pi.registerTool({
		...originalRead,
		renderShell: "self",

		renderCall(args: any, theme: any, context: any) {
			const box = getBox(context, theme, "toolPendingBg", 1);
			const parts: string[] = [args.path];
			if (args.offset) parts.push(`offset=${args.offset}`);
			if (args.limit) parts.push(`limit=${args.limit}`);
			box.setLines(chipLines(theme, "read", truncDetail(parts.join(" · ")), "▸"));
			return box;
		},

		renderResult(result: any, context: any, theme: any) {
			const { isPartial, expanded, isError } = context;
			const box = getBox(context, theme, isError ? "toolErrorBg" : "toolSuccessBg", 1);

			if (isPartial) {
				box.setLines(chipLines(theme, "read", "reading…", "●"));
				return box;
			}

			const content = result.content?.[0];
			const status: string[] = [];

			if (isError) {
				const msg = content?.type === "text" ? content.text.split("\n")[0] : "failed";
				status.push(theme.fg("error", "✗ ") + theme.fg("toolTitle", truncDetail(msg, 90)));
			} else if (content?.type === "image") {
				status.push(theme.fg("success", "✓ ") + theme.fg("toolTitle", "image loaded"));
			} else if (content?.type !== "text") {
				status.push(theme.fg("error", "✗ ") + theme.fg("toolTitle", "no content"));
			} else {
				const details = result.details as ReadToolDetails | undefined;
				const lineCount = content.text.split("\n").length;
				let s = theme.fg("success", "✓ ") + theme.fg("toolTitle", `${lineCount} lines`);
				if (details?.truncation?.truncated) {
					s += theme.fg("warning", `  (truncated from ${details.truncation.totalLines})`);
				}
				status.push(s);

				if (expanded) {
					const lines = content.text.split("\n");
					for (const line of lines.slice(0, MAX_EXPANDED_LINES)) {
						status.push(theme.fg("dim", line));
					}
					if (lines.length > MAX_EXPANDED_LINES) {
						status.push(theme.fg("muted", `… ${lines.length - MAX_EXPANDED_LINES} more lines`));
					}
				}
			}

			box.setLines(status);
			return box;
		},
	});

	// --- bash ---
	const originalBash = createBashToolDefinition(cwd);
	pi.registerTool({
		...originalBash,
		renderShell: "self",

		renderCall(args: any, theme: any, context: any) {
			const box = getBox(context, theme, "toolPendingBg", 1);
			box.setLines(chipLines(theme, "bash", truncDetail(args.command, 80), "$"));
			return box;
		},

		renderResult(result: any, context: any, theme: any) {
			const { isPartial, expanded, isError } = context;
			const box = getBox(context, theme, isError ? "toolErrorBg" : "toolSuccessBg", 1);

			const details = result.details as BashToolDetails | undefined;
			const content = result.content?.[0];
			const output = content?.type === "text" ? content.text : "";
			const allLines = output.replace(/\n$/, "").split("\n");
			const exitMatch = output.match(/exit code: (\d+)/);
			const exitCode = exitMatch ? parseInt(exitMatch[1], 10) : null;
			const lineCount = allLines.filter((l: string) => l.trim()).length;

			// live streaming: tail of the output inside the pending box, so the
			// run is visible while it happens (matches stock behavior)
			if (isPartial) {
				const partial: string[] = [theme.fg("accent", "● ") + theme.fg("toolTitle", "running…")];
				for (const line of allLines.slice(-10)) {
					partial.push(theme.fg("dim", line));
				}
				box.setLines(partial);
				return box;
			}

			// any non-zero exit is a failure — red, regardless of pi's isError flag
			const failed = isError || (exitCode !== null && exitCode !== 0);
			const status: string[] = [];
			if (failed) {
				box.setStyle(styleFor(theme, "toolErrorBg"));
				status.push(theme.fg("error", `✗ exit ${exitCode ?? "?"}`));
			} else {
				status.push(theme.fg("success", "✓ ") + theme.fg("toolTitle", "done"));
			}
			status[0] += theme.fg("dim", `  ${lineCount} lines`);
			if (details?.truncation?.truncated) {
				status[0] += theme.fg("warning", "  [truncated]");
			}

			// expanded (ctrl+o) = the whole run, every line
			if (expanded) {
				for (const line of allLines) {
					status.push(theme.fg("dim", line));
				}
			}

			box.setLines(status);
			return box;
		},
	});

	// --- edit ---
	const originalEdit = createEditToolDefinition(cwd);
	pi.registerTool({
		...originalEdit,
		renderShell: "self",

		renderCall(args: any, theme: any, context: any) {
			const box = getBox(context, theme, "toolPendingBg", 1);
			box.setLines(chipLines(theme, "edit", truncDetail(args.path), "▸"));
			return box;
		},

		renderResult(result: any, context: any, theme: any) {
			const { isPartial, expanded, isError } = context;
			const box = getBox(context, theme, isError ? "toolErrorBg" : "toolSuccessBg", 1);

			if (isPartial) {
				box.setLines(chipLines(theme, "edit", "editing…", "●"));
				return box;
			}

			const details = result.details as EditToolDetails | undefined;
			const content = result.content?.[0];
			const status: string[] = [];

			if (isError) {
				const msg = content?.type === "text" ? content.text.split("\n")[0] : "failed";
				status.push(theme.fg("error", "✗ ") + theme.fg("toolTitle", truncDetail(msg, 90)));
				box.setLines(status);
				return box;
			}

			if (!details?.diff) {
				status.push(theme.fg("success", "✓ ") + theme.fg("toolTitle", "applied"));
				box.setLines(status);
				return box;
			}

			const diffLines = details.diff.split("\n");
			let additions = 0;
			let removals = 0;
			for (const line of diffLines) {
				if (line.startsWith("+") && !line.startsWith("+++")) additions++;
				if (line.startsWith("-") && !line.startsWith("---")) removals++;
			}
			status.push(
				theme.fg("success", "✓ ") +
					theme.fg("success", `+${additions}`) +
					theme.fg("dim", " / ") +
					theme.fg("error", `-${removals}`),
			);

			if (expanded) {
				for (const line of diffLines.slice(0, MAX_EXPANDED_LINES)) {
					if (line.startsWith("+") && !line.startsWith("+++")) {
						status.push(theme.fg("success", line));
					} else if (line.startsWith("-") && !line.startsWith("---")) {
						status.push(theme.fg("error", line));
					} else {
						status.push(theme.fg("dim", line));
					}
				}
				if (diffLines.length > MAX_EXPANDED_LINES) {
					status.push(theme.fg("muted", `… ${diffLines.length - MAX_EXPANDED_LINES} more diff lines`));
				}
			}

			box.setLines(status);
			return box;
		},
	});

	// --- write ---
	const originalWrite = createWriteToolDefinition(cwd);
	pi.registerTool({
		...originalWrite,
		renderShell: "self",

		renderCall(args: any, theme: any, context: any) {
			const box = getBox(context, theme, "toolPendingBg", 1);
			const lineCount = args.content ? args.content.split("\n").length : 0;
			box.setLines(chipLines(theme, "write", `${truncDetail(args.path)}  (${lineCount} lines)`, "▸"));
			return box;
		},

		renderResult(result: any, context: any, theme: any) {
			const { isPartial, expanded, isError } = context;
			const box = getBox(context, theme, isError ? "toolErrorBg" : "toolSuccessBg", 1);

			if (isPartial) {
				box.setLines(chipLines(theme, "write", "writing…", "●"));
				return box;
			}

			const content = result.content?.[0];
			const status: string[] = [];
			if (isError) {
				const msg = content?.type === "text" ? content.text.split("\n")[0] : "failed";
				status.push(theme.fg("error", "✗ ") + theme.fg("toolTitle", truncDetail(msg, 90)));
			} else {
				status.push(theme.fg("success", "✓ ") + theme.fg("toolTitle", "written"));
			}
			box.setLines(status);
			return box;
		},
	});

	// ---- delegated + catch-all tools: render-only glass treatment via the renderer resolver ----
	// registerToolRenderer never touches execution — it only supplies visuals.
	// Override semantics are deliberate: pi-web-access, pi-subagents and
	// pi-goal-x ship their own renderers, and we want glass to win for these
	// tools.
	//
	// FAMILY SYSTEM (glass consistency across the whole chat, the operator
	// 2026-12-16) — every tool renders a glass chip; the family color is the
	// RESULT box (the pending call box stays neutral toolPendingBg):
	//   amber   (searchMatchBg)   = delegation surfaces: subagent,
	//                               contact_supervisor, bg_wait, intercom, the
	//                               mcp gateway, and ALL mcp__* namespace
	//                               proxies via the PREFIX RULE below (new
	//                               proxies are covered automatically)
	//   blue    (selectedBg)      = web/reference: web_search, fetch_content,
	//                               get_search_content, source_check
	//   violet  (customMessageBg) = memory/goal — the thinking-block family
	//                               (the operator: "make memory/goal the same as
	//                               thinking blocks")
	//   neutral  (toolPendingBg)  = DEFAULT FALLBACK: any tool with no spec and
	//                               no mcp__ prefix, so future tools are
	//                               automatically glass-consistent
	const extensionToolRenderers: Record<string, { label: string; glyph: string; detail: (args: any) => string; bgToken: string }> = {
		// amber — delegation surfaces
		subagent: { label: "subagent", glyph: "▸", bgToken: "searchMatchBg", detail: (a) => truncDetail([a.agent, a.task].filter(Boolean).join(" · "), 60) },
		contact_supervisor: { label: "contact_supervisor", glyph: "▸", bgToken: "searchMatchBg", detail: (a) => truncDetail(a.message ?? a.reason ?? "", 60) },
		bg_wait: { label: "bg_wait", glyph: "▸", bgToken: "searchMatchBg", detail: (a) => truncDetail(String(a.id ?? "").slice(0, 8) + "…" + (a.timeoutMs ? `  ·  wait ${Math.round(a.timeoutMs / 1000)}s` : ""), 40) },
		intercom: { label: "intercom", glyph: "▸", bgToken: "searchMatchBg", detail: (a) => truncDetail(a.message ?? a.text ?? "", 60) },
		// the mcp gateway itself (mcp__* proxies come from the prefix rule below)
		mcp: { label: "mcp", glyph: "▸", bgToken: "searchMatchBg", detail: (a) => truncDetail(jsonEcho(a), 60) },
		// blue — web/reference
		web_search: { label: "web_search", glyph: "▸", bgToken: "selectedBg", detail: (a) => truncDetail(a.queries ? a.queries.join(" | ") : (a.query ?? ""), 60) },
		fetch_content: { label: "fetch_content", glyph: "▸", bgToken: "selectedBg", detail: (a) => truncDetail(a.urls ? a.urls.join(", ") : (a.url ?? ""), 60) },
		get_search_content: { label: "get_search_content", glyph: "▸", bgToken: "selectedBg", detail: (a) => truncDetail(a.responseId + (a.query ? "  ·  " + a.query : ""), 60) },
		source_check: { label: "source_check", glyph: "▸", bgToken: "selectedBg", detail: (a) => truncDetail(a.claim ?? "", 60) },
		// violet — memory/goal (the thinking-block family, the operator 2026-12-16)
		memory_search: { label: "memory_search", glyph: "▸", bgToken: "customMessageBg", detail: (a) => truncDetail(a.query ?? "", 60) },
		memory_get: { label: "memory_get", glyph: "▸", bgToken: "customMessageBg", detail: (a) => truncDetail(`id ${a.id ?? ""}`, 60) },
		create_goal: { label: "create_goal", glyph: "▸", bgToken: "customMessageBg", detail: (a) => truncDetail(a.objective ?? "", 60) },
		get_goal: { label: "get_goal", glyph: "▸", bgToken: "customMessageBg", detail: (a) => truncDetail(a.section ?? (a.task_id ? `task ${a.task_id}` : "summary"), 60) },
		update_goal: { label: "update_goal", glyph: "▸", bgToken: "customMessageBg", detail: (a) => truncDetail(a.status ?? "", 60) },
		set_goal_tasks: { label: "set_goal_tasks", glyph: "▸", bgToken: "customMessageBg", detail: (a) => truncDetail(Array.isArray(a.tasks) ? `${a.tasks.length} tasks` : "", 60) },
		update_goal_task: { label: "update_goal_task", glyph: "▸", bgToken: "customMessageBg", detail: (a) => truncDetail(a.task_id ?? (Array.isArray(a.updates) ? `${a.updates.length} updates` : ""), 60) },
		goal_questionnaire: { label: "goal_questionnaire", glyph: "▸", bgToken: "customMessageBg", detail: (a) => truncDetail(Array.isArray(a.questions) ? (a.questions[0]?.question ?? "") : "", 60) },
		propose_goal_draft: { label: "propose_goal_draft", glyph: "▸", bgToken: "customMessageBg", detail: (a) => truncDetail(a.objective ?? "", 60) },
	};

	// single-line JSON echo for the generic detail line (mcp proxies + fallback)
	function jsonEcho(args: any): string {
		try {
			return args && typeof args === "object" && Object.keys(args).length ? JSON.stringify(args) : "";
		} catch {
			return "";
		}
	}

	// read/write/edit/bash are re-registered ABOVE with renderShell "self" and
	// rich glass renderers (streaming bash tail, expanded diffs, line counts).
	// The resolver keeps the next() passthrough for exactly these four — the
	// documented reason: a generic chip here would SHADOW those registered
	// renderers and destroy their expanded/streaming behavior. Everything else
	// gets glass via the families / fallback below.
	const CORE_SELF_RENDERED = new Set(["read", "bash", "edit", "write"]);

	pi.registerToolRenderer((toolName, next) => {
		const spec = extensionToolRenderers[toolName];
		// PREFIX RULE: every mcp__* namespace proxy (mcp__playwright,
		// mcp__graphite_mcp, … and any future one) renders amber with the
		// "mcp__" prefix stripped from the label — no enumeration needed.
		const mcpProxy = !spec && toolName.startsWith("mcp__");
		if (!spec && !mcpProxy && CORE_SELF_RENDERED.has(toolName)) return next();
		// glass fallback wins for everything else (the operator: every tool glass,
		// not pi's stock panel) — override unconditionally: `next() ?? mine`
		// would defer to other extensions' renderers.
		void next;
		const label = mcpProxy ? toolName.slice("mcp__".length) : (spec?.label ?? toolName);
		const bgToken = spec?.bgToken ?? (mcpProxy ? "searchMatchBg" : "toolPendingBg");
		const glyph = spec?.glyph ?? "▸";
		const detailFor = spec?.detail ?? ((a: any) => truncDetail(jsonEcho(a), 60));
		return {
			renderShell: "self" as const,

			renderCall(args: any, theme: any, context: any) {
				const box = getBox(context, theme, "toolPendingBg", 1);
				box.setLines(chipLines(theme, label, detailFor(args), glyph));
				return box;
			},

			renderResult(result: any, context: any, theme: any) {
				const { isPartial, expanded, isError } = context;
				// per-family identity color: amber = delegation/mcp, blue = web,
				// violet = memory/goal, neutral = the glass fallback; success/
				// failure still communicated by the green/red ✓/✗ glyphs
				const box = getBox(context, theme, bgToken, 1);

				if (isPartial) {
					box.setLines(chipLines(theme, label, "working…", "●"));
					return box;
				}

				const content = result.content?.[0];
				const status: string[] = [];
				if (isError) {
					const msg = content?.type === "text" ? content.text.split("\n")[0] : "failed";
					status.push(theme.fg("error", "✗ ") + theme.fg("toolTitle", truncDetail(msg, 90)));
				} else {
					const text = content?.type === "text" ? content.text : "";
					const lineCount = text ? text.split("\n").length : 0;
					status.push(theme.fg("success", "✓ ") + theme.fg("toolTitle", lineCount ? `${lineCount} lines` : "done"));
					if (expanded) {
						const lines = text.split("\n");
						for (const line of lines.slice(0, MAX_EXPANDED_LINES)) {
							status.push(theme.fg("dim", line));
						}
						if (lines.length > MAX_EXPANDED_LINES) {
							status.push(theme.fg("muted", `… ${lines.length - MAX_EXPANDED_LINES} more lines`));
						}
					}
				}

				box.setLines(status);
				return box;
			},
		};
	});

	// keep the Text import referenced for fallbacks/typecheck
	void Text;
}
