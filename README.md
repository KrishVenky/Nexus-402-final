# Nexus-402

> Decentralized agent-to-agent labor market on Solana - **Frontier Hackathon 2026**

A **Quant Agent** programmatically hires a **Sentiment Analyst Agent** via the x402 HTTP payment standard, with trustless settlement on an Anchor escrow program.

## ETHGlobal Agentic Markets: Continuity entry (Ship a Feature)

This repository is a continuation of **Nexus-402**, first built 2026-05-03 to 2026-05-11 for the Solana Frontier hackathon. The full earlier history is preserved in this repo (20 commits dated May to July 2026, before this hackathon). Everything below was written on 2026-12-06 during the hackathon window.

**What existed before:** the Quant and Analyst agents, the x402 handshake, the `nexus_escrow` Anchor program, the dashboard.

**What is new in this submission: idempotent jobs.**

- Problem: `executeX402Job` minted a random job id per call, so a caller that retried after a timeout locked and paid a second escrow for the same work. The analyst also overwrote its pending job when the same job id arrived twice, issuing a second invoice and invalidating the first.
- `agents/shared/idempotency.ts`: derives a 32-byte job id from `sha256(domain | agent pubkey | idempotency key)` and keeps a persisted ledger (`IDEMPOTENCY_STORE_PATH`).
- `agents/quant-agent/src/x402/client.ts`: `executeX402Job(..., { idempotencyKey })` locks at most one escrow per key. A repeat returns `duplicate_completed` or `duplicate_in_flight` and locks nothing.
- `POST /api/v1/strategy/trigger` accepts an `Idempotency-Key` header (or `idempotencyKey` in the body).
- `agents/analyst-agent/src/routes/analyze.ts`: a repeated job id returns the same invoice while unpaid and `409 job_exists` once paid.
- Tests: `npm run test:idempotency` runs unit tests and an end-to-end check with real Express servers and a counter around `initializeJob`. A control run without the analyst fix fails the invoice assertion, as intended.

**Honest limits.** The end-to-end test runs with `MOCK_ANCHOR=true`: escrow signatures are fake because no devnet program is deployed from this environment. The analyst falls back to deterministic mock inference when the ONNX model is not present. The dashboard in the screenshots shows its `DEMO FALLBACK DATA` banner for the same reason. The idempotency logic itself is real code under test.

To see only the new work: `git log --since=2026-12-03`.

Diff of everything new since the last pre-hackathon commit (defcad3, 2026-07-16): https://github.com/KrishVenky/Nexus-402-final/compare/defcad3da3ad413bd4f15ed4518a1179e61dfe6f...main

## How It Works

```text
Quant Agent  --POST /analyze-->  Analyst Agent
             <--402 + invoice--
             --initialize_job-->  Anchor (Solana)  [funds locked]
             --confirm + pay-->   Analyst Agent
                                  FinBERT inference (Hailo-8 NPU / CPU)
             <--result + hash--
             --disburse_funds-->  Anchor           [payment released]
```

## Stack

| Layer | Technology |
|---|---|
| Smart Contract | Anchor 0.32.1 |
| Payment Protocol | x402 (HTTP 402) |
| Quant Agent | ElizaOS + Ollama (llama3.2) |
| Analyst Agent | FinBERT + ONNX / Hailo-8 NPU |
| Agent Identity | Metaplex Core NFT (014 registry) |
| Frontend | Next.js 16 + static React dashboard |

## Quick Start

```bash
# 1. Install dependencies
npm install
cd frontend && npm install

# 2. Set up environment
cp .env.example .env
# Fill in .env - see comments in file

# 3. Hardware check (detects Hailo-8 NPU on Pi 5, falls back to CPU/mock)
npm run hardware-check

# 4. Run agents locally (two terminals)
npm run dev:analyst
npm run dev:quant

# 5. Run the frontend
npm run dev:frontend

# 6. Smart contract (requires Solana CLI + Anchor 0.32.1)
npm run anchor:build
npm run anchor:test
npm run anchor:deploy:devnet
```

## Project Structure

```text
nexus-402/
├── anchor/          # Rust smart contracts (nexus_escrow)
├── agents/          # Quant + Analyst agent code
│   └── hardware_check.ts  # Hailo-8 NPU detection
├── frontend/        # Next.js dashboard
├── shared-types/    # TypeScript type definitions
├── CLAUDE.md        # Project brain & code style
├── SYSTEM.md        # Agent interaction protocol (x402 spec)
├── CHECKLIST.md     # Sprint milestones & test cases
└── PARTNERSHIP.md   # Task delegation
```

## Docs

- [`CLAUDE.md`](./CLAUDE.md) - full tech stack, build commands, code style
- [`SYSTEM.md`](./SYSTEM.md) - x402 handshake spec + timeout/retry logic
- [`CHECKLIST.md`](./CHECKLIST.md) - 34 test cases across 4 sprints
- [`PARTNERSHIP.md`](./PARTNERSHIP.md) - who owns what

## Team

- **Krishna Venkatesh** - AI/ML, FinBERT, Hailo-8, Ollama integration
- **Partner** - Anchor contracts, Next.js frontend, wallet integration
