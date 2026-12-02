import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Run integration test files sequentially so real PostgreSQL suites never race on selvanta_test.
    fileParallelism: false,
  },
});
