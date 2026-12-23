#!/usr/bin/env python3
"""Apply the glass-ui thinking-block patch to a pi release.

Handles two pi layouts:
- bundled (pi >= 1.8.0): dist/bundle/chunks/chunk-*.js — the runtime loads
  these; the modular dist files are dead code there.
- modular (pi <= 1.7.0): dist/modes/interactive/components/assistant-message.js

Pattern-based so minor version drift is tolerated. Exits 1 (caller should
restore pristine / skip) if the code no longer matches.

Usage: apply_patch.py <release-dir> [stash-modular-file]
Prints "PATCHED:<path>" on success.
"""
import re
import sys
from pathlib import Path

MARKER = "glass-ui patch"


def fail(msg: str) -> None:
    print(f"glass-patch: FAILED — {msg}", file=sys.stderr)
    sys.exit(1)


# ---------------------------------------------------------------- bundled ----

CHUNK_CLASS_ANCHOR = "AssistantMessageComponent=class extends Container{"
CHUNK_VAR_ANCHOR = 'var OSC133_ZONE_START='

GLASS_CHUNK_CLASS = '''// ===== glass-ui patch: rounded filled frames for thinking blocks (bundle) =====
// NOTE: patched locally (see glass-patch). pi updates overwrite this file and
// revert the patch; re-run apply-glass-patch.sh (or your post-update hook).
class GlassFrame{constructor(child,bgToken,borderToken,padX=1,fit=!1){this.child=child;this.bgToken=bgToken;this.borderToken=borderToken;this.padX=Math.max(0,padX);this.fit=fit;this.cache=void 0}invalidate(){this.cache=void 0;typeof this.child.invalidate=="function"&&this.child.invalidate()}render(width){if(width<10)return this.child.render(width);if(this.cache&&this.cache.width===width)return this.cache.out;const border=s=>theme.fg(this.borderToken,s),bg=s=>theme.bg(this.bgToken,s),innerW=width-2,contentW=Math.max(1,innerW-this.padX*2),rows=[];for(const line of this.child.render(contentW)){const parts=line.includes("\\n")?line.split("\\n"):[line];for(const part of parts)rows.push(truncateToWidth(part,contentW).replace(/ +$/,""))}rows.length===0&&rows.push("");const widest=Math.max(...rows.map(r=>visibleWidth(r))),boxW=this.fit?Math.min(width,widest+this.padX*2+2):width,fill=boxW-2-this.padX*2,out=[];out.push(bg(border("╭"+"─".repeat(boxW-2)+"╮")));for(const row of rows){const pad=" ".repeat(Math.max(0,fill-visibleWidth(row))),inner=" ".repeat(this.padX)+row+pad+" ".repeat(this.padX);out.push(bg(border("│")+inner+border("│")))}return out.push(bg(border("╰"+"─".repeat(boxW-2)+"╯"))),this.cache={width,out},out}}
const TB_WORDS="thinking,pondering,cogitating,musing,reflecting,contemplating,ruminating,deliberating,reasoning,mulling,brooding,wondering,puzzling,meditating,weighing,considering,plotting,scheming,speculating,hypothesizing,theorizing,analyzing,exploring,imagining,envisioning,dreaming,calculating,computing,processing,deciphering,untangling,sifting,gathering,scouting,surveying,percolating,brewing,simmering,marinating,dissecting,examining,probing,questioning,brainstorming,ideating,deducing,inferring,synthesizing,connecting,crafting,hatching,wandering,noodling,ratiocinating,philosophizing,appraising,evaluating,assessing,interpreting,decoding,parsing,conjecturing,surmising,postulating,extrapolating,triangulating,correlating,scrutinizing,perusing,investigating,delving,excavating,spelunking,sleuthing,scavenging,foraging,rummaging,fossicking,roaming,meandering,wayfaring,questing,winnowing,collating,cataloguing,distilling,steeping,fermenting,clarifying,unravelling,tracing,weaving,forging,whittling,tinkering,honing,sketching,drafting,architecting,orchestrating,prototyping,iterating,simulating,conjuring";
class ThoughtBubble{constructor(label,active,seed){this.label=label;this.active=!!active;this.seed=seed??"";this.cache=void 0}invalidate(){this.cache=void 0}render(width){const white=theme.colors["text"],violet=theme.colors["customMessageBg"],paint=s=>theme.style(s,{fg:white}),words=TB_WORDS.split(","),h=(s=>{let x=0;for(let i=0;i<s.length;i++)x=(x*31+s.charCodeAt(i))|0;return Math.abs(x)})(this.seed||String(Math.random())),label=this.label.replace(/Thinking/i,words[h%words.length]),center=theme.italic(theme.style("\\u231b "+label,{fg:violet,bg:white})),cw=visibleWidth(center),W=cw+10;if(width<W+4)return[truncateToWidth(center,width)];const frame=this.active?Math.floor(Date.now()/260)%4:0;if(this.cache&&this.cache.width===width&&this.cache.frame===frame&&this.cache.label===label)return this.cache.out;const body="█".repeat(W-2),tail=[[W-7,W-10,2],[W-7,W-11,3],[W-8,W-11,2],[W-8,W-10,1]][frame],out=[paint("▄"+body+"▄"),paint("█".repeat(5))+center+paint("█".repeat(5)),paint("▀"+body+"▀"),paint(" ".repeat(tail[0])+"▄▄"),paint(" ".repeat(tail[1])+"▄"+" ".repeat(tail[2])+"▀▀")];return this.cache={width,frame,label,out},out}}
// ===== end glass-ui patch (bundle) =====
'''

CHUNK_OLD = 'thinkingComponent=hidden?new Text(theme.italic(theme.fg("thinkingText",this.hiddenThinkingLabel)),this.outputPad,0):markdownBlock("thinking",thinking,()=>new Markdown(thinking,this.outputPad,0,this.markdownTheme,{color:text=>theme.fg("thinkingText",text),italic:!0},{transform:createMarkdownTransform("assistant-thinking",()=>this.isStreaming,this.markdownTransformers,this.messageId,this.timestamp)}))'

CHUNK_NEW = 'thinkingComponent=hidden?new ThoughtBubble(this.hiddenThinkingLabel,this.isStreaming,(this._tbSeed??(this._tbSeed=Math.random()))+":"+runIndex):new GlassFrame(markdownBlock("thinking",thinking,()=>new Markdown(thinking,0,0,this.markdownTheme,{color:text=>theme.fg("thinkingText",text),italic:!0},{transform:createMarkdownTransform("assistant-thinking",()=>this.isStreaming,this.markdownTransformers,this.messageId,this.timestamp)})),"customMessageBg","thinkingText",1,!1)'


def patch_chunk(release: Path) -> Path:
    chunks_dir = release / "dist" / "bundle" / "chunks"
    candidates = sorted(chunks_dir.glob("chunk-*.js"))
    target = None
    for c in candidates:
        if CHUNK_CLASS_ANCHOR in c.read_text():
            target = c
            break
    if target is None:
        fail("no bundle chunk contains AssistantMessageComponent — layout changed?")

    text = target.read_text()
    if MARKER in text:
        print(f"glass-patch: already applied to {target.name}")
        print(f"PATCHED:{target}")
        return target

    backup = target.with_suffix(".js.orig-glass")
    if not backup.exists():
        backup.write_text(text)

    # insert the GlassFrame class before the var chain that declares the component
    if CHUNK_VAR_ANCHOR not in text:
        fail("bundle var anchor not found — pi internals changed?")
    text = text.replace(CHUNK_VAR_ANCHOR, GLASS_CHUNK_CLASS + CHUNK_VAR_ANCHOR, 1)

    # wrap the thinking construction
    if CHUNK_OLD not in text:
        fail("minified thinkingComponent expression not found — pi internals changed?")
    text = text.replace(CHUNK_OLD, CHUNK_NEW, 1)

    target.write_text(text)

    if MARKER not in target.read_text():
        fail("marker missing after write")
    print(f"glass-patch: applied to bundle chunk {target.name}")
    print(f"PATCHED:{target}")
    return target


# --------------------------------------------------------------- modular ----

def patch_modular(release: Path, stash: Path) -> Path:
    target = release / "dist" / "modes" / "interactive" / "components" / "assistant-message.js"
    if not target.is_file():
        fail(f"target not found: {target}")
    if not stash.is_file():
        fail(f"stash file not found: {stash}")

    text = target.read_text()
    stash_text = stash.read_text()

    if MARKER in text:
        print("glass-patch: already applied")
        print(f"PATCHED:{target}")
        return target

    m = re.search(
        r"// ===== glass-ui patch: rounded filled frames.*?// ===== end glass-ui patch =====",
        stash_text,
        re.DOTALL,
    )
    if not m:
        fail("could not extract GlassFrame block from stash")
    glass_block = m.group(0)

    m = re.search(
        r"([ \t]*)// glass-ui patch: thinking renders inside a rounded filled frame;\n"
        r".*?// glass-ui patch:end-thinking\n",
        stash_text,
        re.DOTALL,
    )
    if not m:
        fail("could not extract thinking block from stash")
    new_thinking = m.group(0)

    imp = re.search(r'import \{ ([^}]*?) \} from "@earendil-works/pi-tui";', text)
    if not imp:
        fail("pi-tui import line not found — pi internals changed?")
    names = [n.strip() for n in imp.group(1).split(",") if n.strip()]
    for extra in ("truncateToWidth", "visibleWidth"):
        if extra not in names:
            names.append(extra)
    text = text[: imp.start()] + f'import {{ {", ".join(names)}, }} from "@earendil-works/pi-tui";' + text[imp.end():]

    theme_imp = re.search(r'import \{ getMarkdownTheme, theme \} from "\.\./theme/theme\.js";', text)
    if not theme_imp:
        fail("theme import line not found — pi internals changed?")
    insert_at = theme_imp.end()
    text = text[:insert_at] + "\n\n" + glass_block + text[insert_at:]

    old_thinking = re.search(
        r"[ \t]*const thinkingComponent = hidden\n"
        r"\s*\? new Text\(theme\.italic\(theme\.fg\(\"thinkingText\", this\.hiddenThinkingLabel\)\), this\.outputPad, 0\)\n"
        r"\s*: markdownBlock\(\"thinking\",.*?^\s*\}\)\);\n",
        text,
        re.DOTALL | re.MULTILINE,
    )
    if not old_thinking:
        fail("thinkingComponent block not found — pi internals changed?")
    indent = " " * (len(old_thinking.group(0)) - len(old_thinking.group(0).lstrip()))
    stash_lines = new_thinking.split("\n")
    stash_indent = stash_lines[0][: len(stash_lines[0]) - len(stash_lines[0].lstrip())]
    renormalized = "\n".join(
        (indent + line[len(stash_indent):]) if line.startswith(stash_indent) else line
        for line in stash_lines
    )
    text = text[: old_thinking.start()] + renormalized + text[old_thinking.end():]

    target.write_text(text)

    if MARKER not in target.read_text():
        fail("marker missing after write")
    print("glass-patch: applied successfully")
    print(f"PATCHED:{target}")
    return target


# ----------------------------------------------------------------- main ----

CHUNK_SEARCH_ANCHOR = "AltScreenSearchComponent=class"
CHUNK_SEARCH_MARKER = "glass-ui search patch"
CHUNK_SEARCH_OLD = 'safeWidth===1?["\\u250C","\\u2502","\\u2514"]:[`\\u250C${"\\u2500".repeat(innerWidth)}\\u2510`,`\\u2502${content}\\u2502`,`\\u2514${"\\u2500".repeat(leftRuleWidth)}${renderedButtons?" ":""}${renderedButtons}${renderedButtons?" ":""}${"\\u2500".repeat(rightRuleWidth)}\\u2518`]'
CHUNK_SEARCH_NEW = '// ' + CHUNK_SEARCH_MARKER + '\n' + 'safeWidth===1?[theme.bg("userMessageBg",theme.fg("accent","\\u2554")),theme.bg("userMessageBg",theme.fg("accent","\\u2551")),theme.bg("userMessageBg",theme.fg("accent","\\u255A"))]:[theme.bg("userMessageBg",theme.fg("accent",`\\u2554${"\\u2500".repeat(innerWidth)}\\u2557`)),theme.bg("userMessageBg",theme.fg("accent","\\u2551")+content+theme.fg("accent","\\u2551")),theme.bg("userMessageBg",theme.fg("accent",`\\u255A${"\\u2500".repeat(leftRuleWidth)}${renderedButtons?" ":""}${renderedButtons}${renderedButtons?" ":""}${"\\u2500".repeat(rightRuleWidth)}\\u255D`))]'


def patch_search_box(release: Path) -> None:
    """Glass-style the fullscreen search box (rounded, muted border, panel fill)."""
    chunks_dir = release / "dist" / "bundle" / "chunks"
    if not chunks_dir.is_dir():
        return  # modular layout: search box lives in pi-tui (not patched)
    target = None
    for c in sorted(chunks_dir.glob("chunk-*.js")):
        if CHUNK_SEARCH_ANCHOR in c.read_text():
            target = c
            break
    if target is None:
        return
    text = target.read_text()
    if CHUNK_SEARCH_MARKER in text:
        print(f"glass-patch: search box already applied to {target.name}")
        print(f"PATCHED:{target}")
        return
    backup = target.with_suffix(".js.orig-glass")
    if not backup.exists():
        backup.write_text(text)
    if CHUNK_SEARCH_OLD not in text:
        print("glass-patch: WARNING — search box pattern not found (non-fatal)", file=sys.stderr)
        return
    text = text.replace(CHUNK_SEARCH_OLD, CHUNK_SEARCH_NEW, 1)
    target.write_text(text)
    print(f"glass-patch: search box applied to {target.name}")
    print(f"PATCHED:{target}")


def main() -> None:
    release = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    stash = Path(sys.argv[2]) if len(sys.argv) > 2 else Path.home() / ".pi/agent/glass-patch/assistant-message.js"
    if release is None:
        fail("usage: apply_patch.py <release-dir> [stash-modular-file]")
    if not release.is_dir():
        fail(f"release dir not found: {release}")

    # accept either the release dir or the package root
    pkg = release / "node_modules" / "@earendil-works" / "pi-coding-agent"
    if (release / "dist").is_dir():
        package = release
    elif (pkg / "dist").is_dir():
        package = pkg
    else:
        fail(f"no pi-coding-agent dist under {release}")

    if (package / "dist" / "bundle" / "chunks").is_dir():
        patch_chunk(package)
        patch_search_box(package)
    else:
        patch_modular(package, stash)


if __name__ == "__main__":
    main()
