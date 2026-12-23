# Excluded and optional third-party components

The starter kit bundles engine-authored orchestration files and skills. The items below are intentionally excluded because they are upstream frameworks, adapters around external packages, client-specific integrations, or optional business modules. Install them separately only when you have a concrete use for them.

| Name | Provenance / URL | How to install |
|---|---|---|
| `algorithmic-art` | Upstream skill with its own complete terms; the bundled `studio-algorithmic-art` process layer expects it when used. | Install the upstream skill into `~/.pi/agent/skills/algorithmic-art/`, then review its license. |
| `copywriting` | Extends `github.com/coreyhaines31/marketingskills` and other upstream writing material. | Obtain the upstream skill separately and review its licenses before adding it. |
| `hyperframes` and `hyperframes-*` | HyperFrames framework documentation and CLI/runtime guidance; see the official HyperFrames project documentation. | Install the HyperFrames skill bundle from its upstream distribution, then add the matching runtime/CLI. |
| `remotion-*` | Remotion framework guidance and examples; official docs: https://www.remotion.dev/docs/ | Install the Remotion skills from the upstream distribution and install the project dependencies they require. |
| `mediabunny` | Mediabunny browser media library; https://mediabunny.dev/ | Install Mediabunny in the project that needs it and add the skill separately. |
| `just-scrape` | ScrapeGraph AI CLI; https://github.com/ScrapeGraphAI/just-scrape | Install with `npm install -g just-scrape`, configure its provider key, then add the skill separately. |
| `watch-skill-video-evidence` | Engine adapter around upstream `watch-skill`; https://github.com/oxbshw/watch-skill | Install the upstream CLI with its documented Python toolchain, then add the adapter separately. |
| `webapp-testing` | Upstream Playwright testing skill with its own complete terms. | Install the upstream skill and Python Playwright according to its documentation. |
| `herdr` | External terminal multiplexer integration; requires the Herdr runtime. | Install Herdr using its official distribution, then add the skill separately. |
| `last30days` | House wrapper around a third-party social-signal research engine (pinned local install; needs its own runtime and API keys). | Install the upstream last30days engine separately, add the skill under `~/.pi/agent/skills/last30days/`, and review its licenses and key requirements. |
| `studio-pricing-intake` | Pricing-intake skill for the quote pipeline; depends on a business-specific deterministic pricing engine (`price_engine.py`) not included here. | Not bundled; define your own pricing policy and deterministic engine, or adapt the skill to your own. |
| Sensitive payment-provider onboarding skill | Client-specific payment-provider integration with credentials and legal acceptance steps. | Not bundled; use only an independently reviewed integration for your own provider and context. |
| `studio-client-deploy` | Deployment convention tied to a particular business, host, and credential setup. | Define your own deployment policy and runner; do not copy a deployment runner without reviewing it. |

## Excluded binaries and business runners

- `bin/pi` is supplied by the official Pi installation rather than this kit. Install Pi using the official command in `SETUP.md`.
- `bin/fd` and `bin/rg` are platform binaries and are not redistributed. Install `fd` and `ripgrep` from your operating system package manager or their official releases.
- `bin/studio-deploy` is a business-specific deployment runner and is not included. Use your own approved deployment mechanism.
- Generic engine-authored ops tools ARE included: `bin/github-comment.py` (GitHub issue/PR engagement helper), `bin/site-maintenance.py` (deterministic, report-only site monitor — runtime state and site registry are yours to create), `bin/usage-report.py` (per-session token/cost usage report from local session logs — no network, no writes), `bin/openrouter-routing-check.py` (OpenRouter seat-model routing drift check for standing policy #16, plus the `systemd/openrouter-routing-check.{service,timer}` unit templates), and `bin/studio-sanitize` (served-tree comment stripper used by the sanitation law in APPEND_SYSTEM.md policy #3).
- Workstation-maintenance and voice utilities are NOT bundled (machine-specific): `bin/vpn-exec.sh` (tunnel helper), `bin/lan-sweep`, `bin/pihole-roam/` (home-DNS guard), `bin/say` + `bin/kokoro-say-daemon.py` (local TTS), `bin/security-bot`, and `bin/herdr-restart-pi`. Write your own or use your system tools.

## Memory module — included code, excluded runtime state

The librarian memory system ships as code only (`memory/*.py|js`, `memory/test_write_exclusivity.sh`, `extensions/memory-router.ts`, `bin/memory-librarian-cron.sh`, `agents/memory-librarian.md`). Deliberately excluded personal/runtime state: `memory/memory.db*` (your record store), `memory/.env` (provider keys for consolidation), `memory/consolidation.{log,lock}`, `memory/model-outputs/` (run journals), `memory/goldset/` (internal evaluation data), `memory/seed/` (personal seed data), and `memory/__pycache__/`. All are created or supplied on the target machine.

## Corvid extension — included runtime, excluded authoring assets

The TUI character extension ships as runtime code (`extensions/corvid/*.ts`, `test/harness.ts`, `README.md`), the frozen artboards (`extensions/corvid/assets/manual/*.png`), the optional pi-subagents widget patch (`patch-pi-subagents-widget.mjs` + `PI-SUBAGENTS-WIDGET-PATCH.md`), and its matching theme (`themes/glass.json`). Deliberately excluded authoring/exploration material: the art exploration galleries and preview captures, wordmark drafts, the derivation scripts (`odin-derive.mjs`, `derive-sprite.py`, `gallery-gen.mjs`, `odin-dissolve.mjs`, `vendor-dither.mjs`), the vendored third-party dither core those scripts use (MIT; not redistributed here), and the live-TUI repro harness. The pixel art is the author's original artwork, shipped under this repository's license. The optional widget patch edits an installed `pi-subagents` bundle at the user's own risk; re-apply it after every `pi-subagents` update.

## Atlas companion tool — included source, excluded research material

`atlas/` is a standalone Node/TypeScript project (its own `package.json`), not installed into the Pi agent home by the kit copy. It ships source (`src/`, `web/`, `bin/`), synthetic fixtures, tests, visual baselines captured from those synthetic fixtures, and a systemd user-unit template (`deploy/pi-atlas.service`, placeholders only). Deliberately excluded: the authoring `.studio/` process record, the `references/` image and research set (third-party reference imagery, not redistributed), the `spike/` research scratch, per-worker handoff notes, and `node_modules`/build output. Third-party dependencies resolve from the project's `package.json`/lockfile under their own licenses (`elkjs` EPL-2.0, `@xyflow/react` MIT, remaining packages MIT/Apache-2.0). The bundled Public Sans font ships with its OFL license text (`web/src/styles/fonts/OFL-PublicSans-LICENSE.txt`).

Verify upstream licenses before redistributing any excluded component or adding it to a derivative kit.

The media-use skill's sample audio binaries are omitted from this text-first kit; provide your own licensed media assets when using that skill.
