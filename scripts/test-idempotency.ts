import assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { deriveJobId, IdempotencyLedger } from "../agents/shared/idempotency";
import { hexToBytes32 } from "../agents/shared/crypto";

const AGENT_A = "AgentAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const AGENT_B = "AgentBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";

// deterministic, 32 bytes, scoped to the agent and the key
const a1 = deriveJobId(AGENT_A, "order-12345");
assert.strictEqual(a1, deriveJobId(AGENT_A, "order-12345"));
assert.strictEqual(hexToBytes32(a1).length, 32);
assert.notStrictEqual(a1, deriveJobId(AGENT_A, "order-12346"));
assert.notStrictEqual(a1, deriveJobId(AGENT_B, "order-12345"));
assert.throws(() => deriveJobId(AGENT_A, "short"));
assert.throws(() => deriveJobId(AGENT_A, "x".repeat(129)));

// ledger: a second begin() with the same key is a duplicate, not a new job
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "idem-")), "ledger.json");
const l1 = new IdempotencyLedger(file);
const first = l1.begin("order-12345", a1, 1000);
assert.strictEqual(first.created, true);
const dup = l1.begin("order-12345", a1, 2000);
assert.strictEqual(dup.created, false);
assert.strictEqual(dup.entry.startedAt, 1000);

// completion is persisted and survives a restart
l1.complete("order-12345", "ab".repeat(32), 3000);
const l2 = new IdempotencyLedger(file);
assert.strictEqual(l2.get("order-12345")?.status, "completed");
assert.strictEqual(l2.begin("order-12345", a1).created, false);

// a failed job can be retried under the same key
l2.begin("order-99999999", deriveJobId(AGENT_A, "order-99999999"), 1);
l2.fail("order-99999999", "inference_timeout", 2);
assert.strictEqual(l2.begin("order-99999999", deriveJobId(AGENT_A, "order-99999999"), 3).created, true);

console.log("idempotency tests passed");
