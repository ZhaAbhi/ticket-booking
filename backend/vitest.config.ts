import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["./src/testSetup.ts"],
    testTimeout: 30_000
  }
});
