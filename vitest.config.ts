import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  // "server-only" throws outside a React Server environment; tests import server modules directly.
  resolve: { alias: { "@": path.resolve(__dirname, "src"), "server-only": path.resolve(__dirname, "src/tests/stubs/server-only.ts") } },
  test: { include: ["src/tests/**/*.test.ts"], environment: "node" },
});
