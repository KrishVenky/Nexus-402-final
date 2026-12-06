import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";

/**
 * Idempotent job ids for the Quant Agent.
 *
 * WHY: executeX402Job used to mint a random job id on every call, so a caller
 * that retried after a timeout locked and paid a second escrow for the same
 * work. Deriving the job id from a caller-supplied idempotency key makes a
 * retry resolve to the same Job PDA instead of a new one.
 */

const DOMAIN = "nexus-402/job/v1";

/** 64-char hex (32 bytes), so it fits the Anchor `job_id: [u8; 32]` seed. */
export const deriveJobId = (agentPubkey: string, idempotencyKey: string): string => {
  if (idempotencyKey.length < 8 || idempotencyKey.length > 128) {
    throw new Error("idempotency key must be 8 to 128 characters");
  }
  return crypto
    .createHash("sha256")
    .update(`${DOMAIN}|${agentPubkey}|${idempotencyKey}`, "utf8")
    .digest("hex");
};

export type LedgerEntry = {
  idempotencyKey: string;
  jobId: string;
  status: "in_flight" | "completed" | "failed";
  proofHash?: string;
  startedAt: number;
  finishedAt?: number;
  error?: string;
};

export class IdempotencyLedger {
  private entries = new Map<string, LedgerEntry>();

  constructor(private readonly filePath?: string) {
    if (filePath && fs.existsSync(filePath)) {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as LedgerEntry[];
      for (const e of raw) this.entries.set(e.idempotencyKey, e);
    }
  }

  get(key: string): LedgerEntry | undefined {
    return this.entries.get(key);
  }

  /** Returns the existing entry, or records a new in-flight one. */
  begin(key: string, jobId: string, now = Date.now()): { entry: LedgerEntry; created: boolean } {
    const existing = this.entries.get(key);
    // A failed job may be retried under the same key; anything else is a duplicate.
    if (existing && existing.status !== "failed") return { entry: existing, created: false };
    const entry: LedgerEntry = { idempotencyKey: key, jobId, status: "in_flight", startedAt: now };
    this.entries.set(key, entry);
    this.persist();
    return { entry, created: true };
  }

  complete(key: string, proofHash: string, now = Date.now()): void {
    const e = this.must(key);
    e.status = "completed";
    e.proofHash = proofHash;
    e.finishedAt = now;
    this.persist();
  }

  fail(key: string, error: string, now = Date.now()): void {
    const e = this.must(key);
    e.status = "failed";
    e.error = error;
    e.finishedAt = now;
    this.persist();
  }

  private must(key: string): LedgerEntry {
    const e = this.entries.get(key);
    if (!e) throw new Error(`unknown idempotency key: ${key}`);
    return e;
  }

  private persist(): void {
    if (!this.filePath) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify([...this.entries.values()], null, 2));
  }
}
