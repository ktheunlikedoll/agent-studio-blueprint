# Synthetic fixtures

Every fixture is a config home (`agents/`, `skills/`, `settings.json`, `mcp.json`,
`npm/node_modules/pi-subagents/agents/`, `agents/MODEL-ROSTER.md` where present).
All names, models and descriptions are synthetic. There is no owner data here, and no
absolute paths (skill symlinks are relative). The tests assert this.

| Fixture | What it is | Designed figures (asserted in `tests/derive/golden.test.ts`) |
|---|---|---|
| `config-min` | 2 packages (1 agent each) + 1 unpackaged agent. No builtins dir, no `mcp.json`, no `skills/`. | R1 pkgalpha 1, R2 pkgbeta 1, R3 unpackaged 1, R4 builtin 0 (empty). Parity 3/3. No issues. |
| `config-full` | Mirrors the real shape with synthetic names. | 53 custom agents across 6 packages (17, 12, 9, 4, 3, 2) + 6 unpackaged. 13 builtin files; 8 override keys (6 disabled, 2 pinned-enabled: `reviewer`, `oracle`); 7 builtin files have no override and are not drawn. 7 agents declare `subagent`. 68 skill entries = 60 real directories + 8 relative symlinks to `fixtures/external-skills/` (outside the home). 8 MCP servers in `mcp.json`. 31 agents declare skills; 10 shared (multi-route) skills; 36 single-route; 22 unused. Two dangling references (`syn-missing-skill`, and `syn-data-visualization` against the real directory `syn-data-visualisation`). One agent with an empty `tools:`. Two agents with no `tools:` key. Parity 55/55. |
| `config-dense` | Stress case: 66 stations, 20 bars, all multi-route. Generated once from `spike/dense-fixture.ts` (`makeDenseFixture`) and committed as static files. | Seven department lanes of 9, 8, 10, 7, 6, 11, 5 and a 10-station builtin lane (R8). Four express stations. 16 skill bars (skill directories) and 4 MCP bars (servers in `mcp.json`, usable only with `evidence/config-dense.mcp-tools.json`). With evidence: 20 interchanges. Without: 16, and 4 servers reported unprobed. Parity 66/66. |
| `config-broken` | Every config-broken class plus two warnings. | See the mechanism list below. CLI exit 1. |

## config-broken mechanisms

- **Unreadable file.** `agents/broken-no-frontmatter.md` has no front-matter block.
  `agents/pkgempty/only-bad.md` names `package: pkgempty` but has no `model:`.
- **Empty package.** `pkgempty` is claimed only by the unreadable `only-bad.md`. The
  department is still derived (package values are read from unreadable files too) and comes
  out with zero stations. It is an empty route, not drawn, and listed in the outline with an
  `empty-package` warning. This is the chosen mechanism for "empty after error exclusion".
- **Duplicate runtime name.** `pkgone/dup-alpha.md` and `pkgone/dup-alpha-copy.md` both
  declare `name: dup-alpha`. The second becomes station `pkgone.dup-alpha#2` and is never dropped.
- **Agent in two packages.** `pkgone/shared-role.md` and `pkgtwo/shared-role.md` share a bare
  name; both carry `package:`, so the namespaced runtime names (`pkgone.shared-role`,
  `pkgtwo.shared-role`) resolve per package. This is informational, not an error.
- **Package-less collision.** `root-agent.md` (unpackaged) and `pkgone/root-agent.md` share a
  bare name where at least one declaration lacks a `package:` field, so a bare reference is
  ambiguous. This is the true-ambiguity error.
- **Dangling skills.** `pkgtwo/lone-bare.md` references `syn-missing-skill` (absent) and
  `syn-data-visualization` (the directory is `syn-data-visualisation`).
- **Override rule.** `settings.json` has `pkgone.dup-alpha` (strict runtime name — always an
  error), `lone-bare` (`{disabled: true}` on a packaged bare name — disabled-only, so it targets
  the builtin and is informational), and `shared-role` (enabled with a `model` on a packaged bare
  name — field-carrying, an error; it also raises the `override-without-builtin-file` warning).
- **Unknown front-matter key.** `pkgone/mystery.md` has `mystery-key:` (warning).
- **Out-of-home symlink.** `skills/ext-linked` links to `fixtures/external-skills/ext-linked` (warning).
- **No `mcp.json`.** Absent means no servers, not an error.

## Evidence files

`evidence/*.mcp-tools.json` are precomputed MCP tool-name evidence
(`{ "<server>": ["tool", ...] }`). Derivation never spawns servers. Without evidence,
every MCP server is unprobed and no MCP usage is drawn.

## Roster files

`agents/MODEL-ROSTER.md` in `config-min`, `config-full` and `config-dense` is the
output of the engine's own `bin/model-sync.py` (no-flag form) run on a temporary copy of
each fixture. The owner's script was only read, never run against the owner's config home.
`config-broken` has no roster, so parity is `not_run` there.

## external-skills

Targets for the relative skill symlinks in `config-full` and `config-broken`. They sit
outside those config homes, so the derivation must classify them as external.
