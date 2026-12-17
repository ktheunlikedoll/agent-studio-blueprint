# pi-atlas — a generated, read-only live system map

pi-atlas renders your Pi agent home as a transit-style map: departments as
routes, agents as stations, skills and MCP servers as interchange bars. Every
node and edge is derived from the engine's own config (agent front matter,
`settings.json`, skills, extensions, `mcp.json`) on every refresh — the map
never holds hand-maintained content, so a model swap or a new agent shows up
without touching the map.

Optional: when the external Herdr runtime is present, a display-only overlay
lights up stations whose sessions are running.

## What it reads

- `PI_ATLAS_CONFIG_HOME`, `PI_CODING_AGENT_DIR`, or `~/.pi/agent` (first set wins)
- agent files (`agents/**/*.md`), `settings.json`, skills, `extensions/`, `mcp.json`
- optional MCP tool-name evidence (`--mcp-evidence <file.json>`)

Nothing is written back to the config home. The server exposes GET routes only
and binds to loopback.

## Run it

```bash
npm install
npm run derive -- --json            # print the derived topology summary
npm run serve                       # serve the interactive map on http://127.0.0.1:7529
npm run build:web                   # rebuild the browser bundle (web/dist) after editing web/
```

The CLI (`bin/pi-atlas.ts`) exposes:

```
pi-atlas derive [--config-home <path>] [--mcp-evidence <file.json>] [--json]
pi-atlas serve  [--config-home <path>] [--mcp-evidence <file.json>] [--port <n>] [--dev <webDistPath>] [--tier t0|t1|t2]
pi-atlas layout [--config-home <path>] ... [--tier t0|t1|t2] [--trunk-sharing | --no-trunk-sharing]
pi-atlas export --out <file.html> [--config-home <path>] [--mcp-evidence <file.json>] [--tier t1|t2] [--no-live]
```

- **serve** — hot-updates on config changes; serves the last good payload on config errors.
- **export** — writes one self-contained HTML file (offline map) and nothing else.
- **tiers** — the layout ladder: `t0` (octilinear), `t1` (orthogonal), `t2` (list fallback).
- **live overlay** — discovered through `HERDR_SOCKET_PATH`; unset means "Herdr: not running".

## Always-on (optional, Linux)

`deploy/pi-atlas.service` is a systemd **user** unit template. Edit the two
placeholders (`/path/to/node`, `/path/to/pi-atlas`) and follow the comments at
the top of the file. It keeps the read-only server on `127.0.0.1:7529` after
logout/reboot (requires `loginctl enable-linger "$USER"`).

## Verify

```bash
npm run typecheck                   # tsc --noEmit
npm test                            # vitest: derive, layout, live, server, export
npm run test:browser                # Python Playwright browser suite (fixtures only)
python3 tests/visual/css_audit.py   # token/contrast/colour-blind audits, optional
```

All fixtures under `fixtures/` are synthetic: every name, model and description
is invented, and `tests/derive/no-owner-data.test.ts` asserts no owner paths
appear in committed source. Visual baselines under `tests/visual/baselines/`
are captured from the synthetic fixtures.

## Layout

| Path | What it is |
| --- | --- |
| `src/derive/` | config discovery, front-matter parsing, topology normalisation, validation |
| `src/layout/` | the tier ladder (octilinear / orthogonal / list), labels, geometry |
| `src/live/` | read-only Herdr adapter and roster overlay |
| `src/server/` | GET-only loopback server, config watch, payload state |
| `src/export/` | single-file offline HTML export |
| `src/shared/` | payload and topology contracts |
| `web/` | React + Vite client (Tailwind, @xyflow/react, elkjs) |
| `bin/` | `pi-atlas` CLI |
| `tests/` | vitest suites, Python browser/visual suites, synthetic fixtures |

Dependencies keep their own licenses: `elkjs` (EPL-2.0), `@xyflow/react` (MIT),
the remaining packages (MIT/Apache-2.0), and the bundled Public Sans font (OFL).
