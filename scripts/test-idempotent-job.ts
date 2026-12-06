/**
 * End-to-end check of idempotent jobs: real Express analyst + quant callback
 * servers, the real x402 client, and a counter around initializeJob.
 *
 * MOCK_ANCHOR=true is set on purpose: there is no devnet program in this
 * environment, so escrow transactions are fake signatures. The idempotency
 * logic under test (job id derivation, ledger, analyst-side dedupe) is real.
 */
process.env["MOCK_ANCHOR"] = "true";
process.env["ANALYST_AGENT_ENDPOINT"] = "http://127.0.0.1:4102";
process.env["QUANT_AGENT_ENDPOINT"] = "http://127.0.0.1:4101";
process.env["LOG_LEVEL"] = "error";

import assert from "assert";
import express from "express";
import { Keypair } from "@solana/web3.js";

async function main(): Promise<void> {
  const { analyzeRouter, jobStore, __resetAnalystStateForTests } = await import(
    "../agents/analyst-agent/src/routes/analyze"
  );
  const { statusRouter } = await import("../agents/analyst-agent/src/routes/status");
  const { callbackRouter } = await import("../agents/quant-agent/src/routes/callbacks");
  const { executeX402Job } = await import("../agents/quant-agent/src/x402/client");
  const { NexusAnchorClient } = await import("../agents/shared/anchor-client");
  const { IdempotencyLedger } = await import("../agents/shared/idempotency");

  const analystWallet = Keypair.generate();
  const quantWallet = Keypair.generate();

  const analyst = express();
  analyst.use(express.json());
  analyst.use((req, _res, next) => {
    (req as any).agentCtx = { wallet: analystWallet, inferenceBackend: "cpu", startedAt: Date.now() };
    next();
  });
  analyst.use("/api/v1", analyzeRouter);
  analyst.use("/api/v1/jobs", statusRouter);
  analyst.get("/api/v1/health", (_req, res) => res.json({ pubkey: analystWallet.publicKey.toBase58() }));

  const quant = express();
  quant.use(express.json());
  quant.use((req, _res, next) => {
    (req as any).wallet = quantWallet;
    next();
  });
  quant.use("/api/v1/callbacks", callbackRouter);

  const servers = [analyst.listen(4102), quant.listen(4101)];

  // count escrow locks
  let escrowLocks = 0;
  const original = NexusAnchorClient.prototype.initializeJob;
  NexusAnchorClient.prototype.initializeJob = function (...args: any[]) {
    escrowLocks += 1;
    return (original as any).apply(this, args);
  };

  const request = {
    task: "sentiment_analysis" as const,
    payload: { symbols: ["BTC"], lookbackHours: 24, source: "all" as const, aggregation: "weighted_mean" as const },
    sla: { maxLatencyMs: 30_000, minConfidence: 0.75 },
  };
  const ledger = new IdempotencyLedger();
  const key = "order-2026-12-06-0001";

  try {
    // 1. First call with a key locks one escrow and completes.
    const first = await executeX402Job(quantWallet, "http://127.0.0.1:4102", request, analystWallet.publicKey, {
      idempotencyKey: key,
      ledger,
    });
    assert.strictEqual(first.success, true, JSON.stringify(first));
    assert.strictEqual(escrowLocks, 1);
    console.log(`PASS 1  first call with key        -> completed, escrow locks = ${escrowLocks}`);

    // 2. Retrying with the same key does not lock or pay again.
    const retry = await executeX402Job(quantWallet, "http://127.0.0.1:4102", request, analystWallet.publicKey, {
      idempotencyKey: key,
      ledger,
    });
    assert.strictEqual(retry.success, false);
    assert.strictEqual((retry as any).reason, "duplicate_completed");
    assert.strictEqual(retry.jobId, first.jobId);
    assert.strictEqual(escrowLocks, 1, "retry must not lock a second escrow");
    assert.strictEqual(jobStore.size, 1);
    console.log(`PASS 2  retry with the same key     -> ${(retry as any).reason}, escrow locks = ${escrowLocks}`);

    // 3. Without a key, a retry still pays twice (the behaviour this feature fixes).
    await executeX402Job(quantWallet, "http://127.0.0.1:4102", request, analystWallet.publicKey, { ledger });
    await executeX402Job(quantWallet, "http://127.0.0.1:4102", request, analystWallet.publicKey, { ledger });
    assert.strictEqual(escrowLocks, 3);
    console.log(`PASS 3  two calls with no key       -> two new escrows, escrow locks = ${escrowLocks} (old behaviour)`);

    // 4. Analyst side: a repeated job id gets the same invoice, then 409 once paid.
    __resetAnalystStateForTests();
    const post = () =>
      fetch("http://127.0.0.1:4102/api/v1/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Job-ID": "ab".repeat(32), "X-Agent-ID": "test" },
        body: JSON.stringify(request),
      });
    const r1 = await post();
    const r2 = await post();
    assert.strictEqual(r1.status, 402);
    assert.strictEqual(r2.status, 402);
    const inv1 = ((await r1.json()) as any).invoice.invoiceId;
    const inv2 = ((await r2.json()) as any).invoice.invoiceId;
    assert.strictEqual(inv1, inv2, "repeated job id must return the same invoice");
    console.log("PASS 4  analyst: repeated job id    -> same invoice returned");
    await fetch("http://127.0.0.1:4102/api/v1/analyze/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: inv1, jobId: "ab".repeat(32), escrowTxSignature: "mock", escrowPda: "mock", confirmedAt: 0 }),
    });
    const r3 = await post();
    assert.strictEqual(r3.status, 409);
    assert.strictEqual(((await r3.json()) as any).error, "job_exists");
    console.log("PASS 5  analyst: job id after pay   -> 409 job_exists");

    console.log("idempotent job tests passed: escrow locks =", escrowLocks);
  } finally {
    servers.forEach((s) => s.close());
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  }
);
