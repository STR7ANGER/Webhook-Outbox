# Webhook Outbox Overview

This service provides a production-style webhook delivery pipeline with durability and deterministic testing in mind.

## Core Concepts

- **Outbox Table**: `WebhookOutbox` stores queued deliveries with attempts, next-attempt times, HTTP metadata, and a per-aggregate `(aggregateId, seq)` ordering guarantee.
- **Worker `tick()`**: Stateless function that leases due rows using `FOR UPDATE SKIP LOCKED`, enforces ordering, delivers webhooks with HMAC headers, and applies exponential backoff with jitter and Retry-After support.
- **DLQ & Replay**: Webhooks exceeding retry budgets or failing with non-retryable responses are marked `dead`. The replay endpoint resets them to `pending`.
- **Receiver Harness**: `/receiver` simulates real consumer behaviors (`success`, `flaky`, `rate-limit`, `fail-400`) while verifying HMAC signatures to support integration tests.

## Technology Stack

- **Runtime**: TypeScript + Express
- **Persistence**: PostgreSQL accessed through Prisma
- **HTTP Delivery**: axios with JSON/HMAC headers
- **Testing**: Jest + Supertest + Prisma against a dockerized Postgres instance

## Local Development Flow

1. `cp env.example .env` and tweak as needed.
2. `docker compose up -d db` (and `db-test` for tests).
3. `npm install`
4. `npx prisma migrate dev --name init`
5. `npm run dev` for the API, `npm run worker:tick` to execute the worker manually.

Run `npm test` to execute the integration suite, and `npm run check:endpoints` to hit each HTTP endpoint and report pass/fail status. 

