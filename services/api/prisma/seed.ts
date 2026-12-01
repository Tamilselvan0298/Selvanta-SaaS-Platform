/**
 * Database seed entry point (foundation scaffold).
 * Populate initial plans, themes, and local development fixtures in Sprint 1+.
 */
async function main() {
  console.log("SELVANTA seed scaffold ready. No seed records inserted yet.");
}

main().catch((error: unknown) => {
  console.error("Seed execution failed:", error);
  process.exit(1);
});
