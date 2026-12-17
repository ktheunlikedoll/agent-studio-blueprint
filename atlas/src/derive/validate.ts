// Cross-file validation. Scan-level issues (unreadable files, front-matter notes, symlinks)
// are already in scan.issues. This adds the rules that need the whole config.
// Error = config-broken class (blocks a clean run). Warning = informational.

import { codeCompare, type ValidationIssue } from "../shared/topology";
import type { Assembled } from "./normalize";
import { issue } from "./issue";
import type { ScanResult } from "./scan";

export function validate(scan: ScanResult, assembled: Assembled): ValidationIssue[] {
  const { topology } = assembled;
  const out: ValidationIssue[] = [...scan.issues];

  // Duplicate runtime names: the second occurrence is kept under `id#n`, never dropped.
  for (const agent of topology.agents) {
    if (agent.duplicateOf !== null) {
      out.push(
        issue("duplicate-runtime-name", `runtime name '${agent.duplicateOf}' declared more than once; second occurrence kept as '${agent.id}'`, {
          provenance: agent.provenance,
          identity: agent.duplicateOf,
        }),
      );
    }
  }

  // Bare name declared in more than one package. Distinct `package:` fields are the designed
  // namespacing (docs/agents.md: the runtime name is `package.name`; serialization keeps `name`
  // and `package` separate), so every declaration packaged ⇒ informational. The error stays for
  // true ambiguity: at least one declaration lacks a `package:` field, so a bare reference
  // (settings override key, chain step, …) cannot resolve to one agent.
  const groupsByBare = new Map<string, { groups: Set<string>; allPackaged: boolean; firstRel: string }>();
  for (const c of scan.customAgents) {
    const entry = groupsByBare.get(c.bare) ?? { groups: new Set<string>(), allPackaged: true, firstRel: c.rel };
    entry.groups.add(c.pkg ?? "unpackaged");
    if (c.pkg === null) entry.allPackaged = false;
    groupsByBare.set(c.bare, entry);
  }
  for (const bare of [...groupsByBare.keys()].sort(codeCompare)) {
    const entry = groupsByBare.get(bare)!;
    if (entry.groups.size > 1) {
      const places = [...entry.groups].sort(codeCompare).join(", ");
      if (entry.allPackaged) {
        out.push(
          issue(
            "agent-in-multiple-packages",
            `bare name '${bare}' is declared in ${places}; namespaced runtime names resolve per package, so this is not ambiguous`,
            { provenance: `${entry.firstRel}:name`, identity: bare },
            "info",
          ),
        );
      } else {
        out.push(
          issue(
            "agent-in-multiple-packages",
            `bare name '${bare}' is declared in ${places}; at least one declaration lacks a 'package:' field, so a bare reference is ambiguous`,
            { provenance: `${entry.firstRel}:name`, identity: bare },
          ),
        );
      }
    }
  }

  // Dangling skill references: identity and reference recorded, pipeline continues.
  for (const d of assembled.dangling) {
    out.push(
      issue("dangling-skill", `skill '${d.reference}' referenced by '${d.identity}' has no skill directory`, {
        provenance: d.provenance,
        identity: d.identity,
        reference: d.reference,
      }),
    );
  }

  // Override rule: overrides apply to builtins. A strict runtime name (pkg.bare) can never be a
  // builtin, so any override on one is an error — never a silent value. A bare name of a packaged
  // custom agent may also be a builtin name: per configuration.md, "disabled: true turns off one
  // built-in agent instead of all of them", so a disabled-only override on such a bare name
  // legitimately targets the builtin and is informational (empirically: studio.scout ran while
  // scout.disabled = true). A bare-name override that carries effective fields (model, thinking,
  // skills, tools, systemPrompt, description, defaultContext, …) cannot resolve to the custom
  // agent and stays an error.
  const strictRuntime = new Set(scan.customAgents.map((c) => (c.pkg !== null ? `${c.pkg}.${c.bare}` : c.bare)));
  const bareOfPackaged = new Set(scan.customAgents.filter((c) => c.pkg !== null).map((c) => c.bare));
  for (const o of scan.settings.overrides) {
    if (strictRuntime.has(o.key)) {
      out.push(
        issue("override-targets-custom-agent", `override key '${o.key}' matches the runtime name of a custom agent (overrides are builtin-only)`, {
          provenance: o.provenance,
          identity: o.key,
        }),
      );
    } else if (bareOfPackaged.has(o.key)) {
      if (o.malformed) {
        out.push(
          issue(
            "override-targets-custom-agent",
            `override key '${o.key}' matches the bare name of a packaged custom agent but the row is malformed and carries no effective fields`,
            { provenance: o.provenance, identity: o.key },
            "info",
          ),
        );
      } else if (o.otherKeys.length === 0) {
        out.push(
          issue(
            "override-targets-custom-agent",
            `override key '${o.key}' is disabled-only and matches the bare name of a packaged custom agent; 'disabled' turns off one built-in agent instead of all of them, so it targets the builtin and does not touch the custom agent`,
            { provenance: o.provenance, identity: o.key },
            "info",
          ),
        );
      } else {
        out.push(
          issue("override-targets-custom-agent", `override key '${o.key}' matches the bare name of a packaged custom agent (overrides are builtin-only)`, {
            provenance: o.provenance,
            identity: o.key,
          }),
        );
      }
    }
  }

  // Warnings.
  const builtinFileKeys = new Set(scan.builtins.map((b) => b.key));
  for (const o of scan.settings.overrides) {
    if (!o.malformed && !o.disabled && !builtinFileKeys.has(o.key)) {
      out.push(
        issue("override-without-builtin-file", `enabled override '${o.key}' has no builtin file; not drawn`, { provenance: o.provenance, identity: o.key }),
      );
    }
  }
  for (const agent of topology.agents) {
    if (agent.kind === "builtin" && agent.model === null) {
      out.push(issue("builtin-model-unset", `builtin '${agent.identity}' has no model from override or front matter`, { provenance: agent.provenance, identity: agent.identity }));
    }
  }
  for (const route of topology.routes) {
    if (route.empty && route.kind !== "builtin") {
      out.push(issue("empty-package", `${route.name} has no readable agents; route not drawn (listed in outline)`, { identity: route.name }));
    }
  }
  if (assembled.unprobedServers.length > 0) {
    out.push(
      issue(
        "mcp-unprobed",
        `MCP tool usage unproven for ${assembled.unprobedServers.length} server(s): ${assembled.unprobedServers.join(", ")}`,
        { provenance: "mcp.json:mcpServers" },
      ),
    );
  }
  return out;
}
