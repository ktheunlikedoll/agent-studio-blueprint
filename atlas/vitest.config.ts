import { defineConfig } from "vitest/config";

// Derivation, server, layout, live and export suites. tests/visual (art-director) and tests/browser (Python) are separate.
export default defineConfig({
  test: {
    include: ["tests/derive/**/*.test.ts", "tests/server/**/*.test.ts", "tests/layout/**/*.test.ts", "tests/live/**/*.test.ts", "tests/export/**/*.test.ts"],
    environment: "node",
  },
});
