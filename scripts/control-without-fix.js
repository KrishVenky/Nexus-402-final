// Control run: swap in the pre-fix analyst route, run the idempotent-job test,
// then restore. The test should FAIL on "repeated job id must return the same
// invoice", which shows the test is checking the fix.
const { execSync, spawnSync } = require("child_process");
const fs = require("fs");

const FILE = "agents/analyst-agent/src/routes/analyze.ts";
const BEFORE_FIX = "ef90fe6~1"; // the commit before the analyst fix

const fixed = fs.readFileSync(FILE, "utf8");
const old = execSync(`git show ${BEFORE_FIX}:${FILE}`, { encoding: "utf8" });
// the test needs this reset hook, which the old file did not have
const hook = "\nexport const __resetAnalystStateForTests = (): void => { jobStore.clear(); usedInvoiceIds.clear(); };\n";

try {
  fs.writeFileSync(FILE, old + hook);
  console.log("Running test against the analyst route WITHOUT the fix...\n");
  const r = spawnSync("npx", ["ts-node", "scripts/test-idempotent-job.ts"], { stdio: "inherit", shell: true });
  console.log(r.status === 0 ? "\nUNEXPECTED: test passed without the fix" : "\nTest failed without the fix, as expected.");
} finally {
  fs.writeFileSync(FILE, fixed);
  console.log("Restored the fixed analyst route.");
}
