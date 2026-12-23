import { Container, Markdown, MouseRegion, Spacer, Text, truncateToWidth, visibleWidth, } from "@earendil-works/pi-tui";
import { getMarkdownTheme, theme } from "../theme/theme.js";

// ===== glass-ui patch: rounded filled frames for thinking blocks =====
// NOTE: this file is patched locally (see assistant-message.js.orig-glass for
// the pristine copy). A pi update overwrites this file and reverts the patch;
// re-apply after updating pi.
class GlassFrame {
    child;
    bgToken;
    borderToken;
    padX;
    fit;
    cache;
    constructor(child, bgToken, borderToken, padX = 1, fit = false) {
        this.child = child;
        this.bgToken = bgToken;
        this.borderToken = borderToken;
        this.padX = Math.max(0, padX);
        this.fit = fit;
    }
    invalidate() {
        this.cache = undefined;
        if (typeof this.child.invalidate === "function") this.child.invalidate();
    }
    render(width) {
        if (width < 10) return this.child.render(width);
        if (this.cache && this.cache.width === width) return this.cache.out;
        const border = (s) => theme.fg(this.borderToken, s);
        const bg = (s) => theme.bg(this.bgToken, s);
        const innerW = width - 2;
        const contentW = Math.max(1, innerW - this.padX * 2);
        const rows = [];
        for (const line of this.child.render(contentW)) {
            const parts = line.includes("\n") ? line.split("\n") : [line];
            // glass-ui patch: trim trailing spaces so fit-width boxes measure real content
            for (const part of parts) rows.push(truncateToWidth(part, contentW).replace(/ +$/, ""));
        }
        if (rows.length === 0) rows.push("");
        const widest = Math.max(...rows.map((r) => visibleWidth(r)));
        const boxW = this.fit ? Math.min(width, widest + this.padX * 2 + 2) : width;
        const fill = boxW - 2 - this.padX * 2;
        const out = [];
        out.push(bg(border("╭" + "─".repeat(boxW - 2) + "╮")));
        for (const row of rows) {
            const pad = " ".repeat(Math.max(0, fill - visibleWidth(row)));
            const inner = " ".repeat(this.padX) + row + pad + " ".repeat(this.padX);
            out.push(bg(border("│") + inner + border("│")));
        }
        out.push(bg(border("╰" + "─".repeat(boxW - 2) + "╯")));
        this.cache = { width, out };
        return out;
    }
}
// glass-ui patch: block-glyph thought bubble for COLLAPSED thinking (near-white silhouette, violet label)
const TB_WORDS = "thinking,pondering,cogitating,musing,reflecting,contemplating,ruminating,deliberating,reasoning,mulling,brooding,wondering,puzzling,meditating,weighing,considering,plotting,scheming,speculating,hypothesizing,theorizing,analyzing,exploring,imagining,envisioning,dreaming,calculating,computing,processing,deciphering,untangling,sifting,gathering,scouting,surveying,percolating,brewing,simmering,marinating,dissecting,examining,probing,questioning,brainstorming,ideating,deducing,inferring,synthesizing,connecting,crafting,hatching,wandering,noodling,ratiocinating,philosophizing,appraising,evaluating,assessing,interpreting,decoding,parsing,conjecturing,surmising,postulating,extrapolating,triangulating,correlating,scrutinizing,perusing,investigating,delving,excavating,spelunking,sleuthing,scavenging,foraging,rummaging,fossicking,roaming,meandering,wayfaring,questing,winnowing,collating,cataloguing,distilling,steeping,fermenting,clarifying,unravelling,tracing,weaving,forging,whittling,tinkering,honing,sketching,drafting,architecting,orchestrating,prototyping,iterating,simulating,conjuring";
class ThoughtBubble {
    label;
    active;
    seed;
    cache;
    constructor(label, active, seed) {
        this.label = label;
        this.active = !!active;
        this.seed = seed ?? "";
    }
    invalidate() {
        this.cache = undefined;
    }
    render(width) {
        const white = theme.colors["text"], violet = theme.colors["customMessageBg"];
        const paint = (s) => theme.style(s, { fg: white });
        const words = TB_WORDS.split(",");
        const h = ((s) => { let x = 0; for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) | 0; return Math.abs(x); })(this.seed || String(Math.random()));
        const label = this.label.replace(/Thinking/i, words[h % words.length]);
        const center = theme.italic(theme.style("\u231b " + label, { fg: violet, bg: white }));
        const cw = visibleWidth(center);
        const W = cw + 10;
        if (width < W + 4) return [truncateToWidth(center, width)];
        const frame = this.active ? Math.floor(Date.now() / 260) % 4 : 0;
        if (this.cache && this.cache.width === width && this.cache.frame === frame && this.cache.label === label) return this.cache.out;
        const body = "█".repeat(W - 2);
        const tail = [[W - 7, W - 10, 2], [W - 7, W - 11, 3], [W - 8, W - 11, 2], [W - 8, W - 10, 1]][frame];
        const out = [
            paint("▄" + body + "▄"),
            paint("█".repeat(5)) + center + paint("█".repeat(5)),
            paint("▀" + body + "▀"),
            paint(" ".repeat(tail[0]) + "▄▄"),
            paint(" ".repeat(tail[1]) + "▄" + " ".repeat(tail[2]) + "▀▀"),
        ];
        return (this.cache = { width, frame, label, out }, out);
    }
}
// ===== end glass-ui patch =====
import { createMarkdownTransform } from "./markdown-transform.js";
const OSC133_ZONE_START = "\x1b]133;A\x07";
const OSC133_ZONE_END = "\x1b]133;B\x07";
const OSC133_ZONE_FINAL = "\x1b]133;C\x07";
/**
 * Component that renders a complete assistant message
 */
export class AssistantMessageComponent extends Container {
    contentContainer;
    hideThinkingBlock;
    markdownTheme;
    hiddenThinkingLabel;
    outputPad;
    markdownTransformers;
    lastMessage;
    hasToolCalls = false;
    isStreaming = false;
    messageId;
    timestamp;
    thinkingVisibilityOverrides = new Map();
    markdownSlots = [];
    zoneLines;
    constructor(message, hideThinkingBlock = false, markdownTheme = getMarkdownTheme(), hiddenThinkingLabel = "Thinking...", outputPad = 1, markdownTransformers = [], messageId, timestamp) {
        super();
        this.hideThinkingBlock = hideThinkingBlock;
        this.markdownTheme = markdownTheme;
        this.hiddenThinkingLabel = hiddenThinkingLabel;
        this.outputPad = outputPad;
        this.markdownTransformers = markdownTransformers;
        this.messageId = messageId;
        this.timestamp = timestamp;
        // Container for text/thinking content
        this.contentContainer = new Container();
        this.addChild(this.contentContainer);
        if (message) {
            this.updateContent(message);
        }
    }
    invalidate() {
        super.invalidate();
        if (this.lastMessage) {
            this.updateContent(this.lastMessage);
        }
    }
    setHideThinkingBlock(hide) {
        this.hideThinkingBlock = hide;
        this.thinkingVisibilityOverrides.clear();
        if (this.lastMessage) {
            this.updateContent(this.lastMessage);
        }
    }
    setHiddenThinkingLabel(label) {
        this.hiddenThinkingLabel = label;
        if (this.lastMessage) {
            this.updateContent(this.lastMessage);
        }
    }
    setOutputPad(padding) {
        this.outputPad = padding;
        // Markdown takes its padding at construction.
        this.markdownSlots = [];
        if (this.lastMessage) {
            this.updateContent(this.lastMessage);
        }
    }
    render(width) {
        const lines = super.render(width);
        if (this.hasToolCalls || lines.length === 0) {
            return lines;
        }
        // Container output is shared across frames; copy it once per change instead of mutating it.
        if (this.zoneLines?.source !== lines) {
            const zoned = [...lines];
            zoned[0] = OSC133_ZONE_START + zoned[0];
            zoned[zoned.length - 1] = OSC133_ZONE_END + OSC133_ZONE_FINAL + zoned[zoned.length - 1];
            this.zoneLines = { source: lines, lines: zoned };
        }
        return this.zoneLines.lines;
    }
    updateContent(message, isStreaming = this.isStreaming) {
        this.lastMessage = message;
        this.isStreaming = isStreaming;
        // Clear content container
        this.contentContainer.clear();
        const previousSlots = this.markdownSlots;
        this.markdownSlots = [];
        const markdownBlock = (kind, text, create) => {
            const slot = previousSlots[this.markdownSlots.length];
            const markdown = slot?.kind === kind ? slot.markdown : create();
            markdown.setText(text);
            this.markdownSlots.push({ kind, markdown });
            return markdown;
        };
        // Spacers are added lazily, right before the next visible content block. This puts a blank
        // line before the first visible block and after each visible thinking run that is followed
        // by more visible content, while hidden thinking runs without a label contribute nothing.
        let needsSpacer = true;
        const addVisibleChild = (child) => {
            if (needsSpacer) {
                this.contentContainer.addChild(new Spacer(1));
                needsSpacer = false;
            }
            this.contentContainer.addChild(child);
        };
        // Render content in order
        let thinkingRunIndex = 0;
        for (let i = 0; i < message.content.length; i++) {
            const content = message.content[i];
            if (content.type === "text" && content.text.trim()) {
                // Assistant text messages with no background - trim the text
                // Set paddingY=0 to avoid extra spacing before tool executions
                const text = content.text.trim();
                addVisibleChild(markdownBlock("text", text, () => new Markdown(text, this.outputPad, 0, this.markdownTheme, undefined, {
                    transform: createMarkdownTransform("assistant", () => this.isStreaming, this.markdownTransformers, this.messageId, this.timestamp),
                })));
            }
            else if (content.type === "thinking") {
                const thinkingBlocks = [];
                for (; i < message.content.length; i++) {
                    const thinkingContent = message.content[i];
                    if (thinkingContent.type !== "thinking") {
                        break;
                    }
                    const thinking = thinkingContent.thinking.trim();
                    if (thinking) {
                        thinkingBlocks.push(thinking);
                    }
                }
                i--;
                if (thinkingBlocks.length === 0) {
                    continue;
                }
                const runIndex = thinkingRunIndex++;
                const hidden = this.thinkingVisibilityOverrides.get(runIndex) ?? this.hideThinkingBlock;
                // A hidden run with an empty label renders nothing, including no spacing.
                if (hidden && !this.hiddenThinkingLabel.trim()) {
                    continue;
                }
                const thinking = thinkingBlocks.join("\n\n");
                // glass-ui patch: thinking renders inside a rounded filled frame;
                // hidden thinking renders as a block-glyph thought bubble
                const thinkingComponent = hidden
                    ? new ThoughtBubble(this.hiddenThinkingLabel, this.isStreaming, (this._tbSeed ?? (this._tbSeed = Math.random())) + ":" + runIndex)
                    : new GlassFrame(markdownBlock("thinking", thinking, () => new Markdown(thinking, 0, 0, this.markdownTheme, {
                        color: (text) => theme.fg("thinkingText", text),
                        italic: true,
                    }, {
                        transform: createMarkdownTransform("assistant-thinking", () => this.isStreaming, this.markdownTransformers, this.messageId, this.timestamp),
                    })), "customMessageBg", "thinkingText", 1, false);
                // glass-ui patch:end-thinking
                addVisibleChild(new MouseRegion(thinkingComponent, (event) => {
                    if (event.type !== "click" || event.button !== "left")
                        return undefined;
                    this.thinkingVisibilityOverrides.set(runIndex, !hidden);
                    if (this.lastMessage)
                        this.updateContent(this.lastMessage);
                    return { handled: true };
                }));
                // Add spacing only when another visible assistant content block follows.
                // This avoids a superfluous blank line before separately-rendered tool execution blocks.
                needsSpacer = true;
            }
        }
        // Check if incomplete/failed - show after partial content.
        // For aborted/error tool calls, tool execution components show the error.
        // Length stops can happen before a tool call is complete, so surface them here too.
        const hasToolCalls = message.content.some((c) => c.type === "toolCall");
        this.hasToolCalls = hasToolCalls;
        if (message.stopReason === "length") {
            this.contentContainer.addChild(new Spacer(1));
            this.contentContainer.addChild(new Text(theme.fg("error", "Response was truncated before completion."), this.outputPad, 0));
        }
        else if (!hasToolCalls) {
            if (message.stopReason === "aborted") {
                const abortMessage = message.errorMessage && message.errorMessage !== "Request was aborted"
                    ? message.errorMessage
                    : "Operation aborted";
                this.contentContainer.addChild(new Spacer(1));
                this.contentContainer.addChild(new Text(theme.fg("error", abortMessage), this.outputPad, 0));
            }
            else if (message.stopReason === "error") {
                const errorMsg = message.errorMessage || "Unknown error";
                this.contentContainer.addChild(new Spacer(1));
                this.contentContainer.addChild(new Text(theme.fg("error", `Error: ${errorMsg}`), this.outputPad, 0));
            }
        }
    }
}
//# sourceMappingURL=assistant-message.js.map