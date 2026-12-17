// Omission counts for the labelled footer (§2.6). Counts only; wording lives in the renderer.

import type { OmissionCounts, Topology } from "../shared/topology";

export function countOmissions(topology: Topology): OmissionCounts {
  const skills = topology.resources.filter((r) => r.kind === "skill");
  const mcp = topology.resources.filter((r) => r.kind === "mcp");
  const definedUnusedSkills = skills.filter((r) => r.users.length === 0).length;
  const definedUnusedMcp = mcp.filter((r) => r.users.length === 0).length;
  return {
    whoCommandsWhom: true,
    singleDeptSkills: skills.filter((r) => r.routeIds.length === 1).length,
    singleDeptMcp: mcp.filter((r) => r.routeIds.length === 1).length,
    definedUnusedSkills,
    definedUnusedMcp,
    definedUnused: definedUnusedSkills + definedUnusedMcp,
    unreadableFiles: topology.unreadable.length,
  };
}
