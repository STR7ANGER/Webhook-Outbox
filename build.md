# Webhook Outbox — README

> **Stack:** TypeScript, Express, Prisma, PostgreSQL, axios, Jest, npm

---

## Overview

This repository implements a **Webhook Outbox** designed for production-minded reliability. It provides:

* Per-aggregate ordering (deliver seq 0…N in order)
* Exponential backoff + jitter and `Retry-After` support
* DLQ (dead-letter) + replay endpoint
* HMAC signing of webhook payloads
* Minimal enqueue / inspect / replay endpoints
* A worker `tick()` suitable for deterministic tests

The implementation uses **TypeScript + Express** for the HTTP API and a **Postgres** database accessed via **Prisma**. HTTP delivery uses **axios**. Tests use **Jest**. The project is intentionally compact and easy to run locally (with `docker-compose` for Postgres).

---

## Contents

```
repo-root/
├─ prisma/
│  ├─ schema.prisma
│  └─ migrations/ (optional)
├─ src/
│  ├─ server.ts           # Express app bootstrap
│  ├─ app.ts              # routes wiring
│  ├─ controllers/
│  │  ├─ enqueue.ts
│  │  └─ outbox.ts
│  ├─ services/
│  │  ├─ outboxService.ts # DB + business logic
│  │  └─ deliverer.ts     # worker tick() + delivery logic
│  ├─ receivers/
│  │  └─ receiver.ts      # test receiver endpoint (success/flaky/etc.)
│  ├─ lib/
│  │  ├─ hmac.ts
│  │  └─ backoff.ts
│  ├─ db.ts               # Prisma client export
│  └─ config.ts           # env config
├─ tests/
│  ├─ integration/
│  │  └─ outbox.spec.ts
│  └─ fixtures/
├─ migrations/ or schema.sql
├─ docker-compose.yml
├─ package.json
└─ README.md
```

---

## Data Model (Postgres)

Primary table: `webhooks_outbox`

```sql
CREATE TABLE webhooks_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  aggregate_id text NOT NULL,
  seq int NOT NULL,
  target_url text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','delivering','delivered','dead')) DEFAULT 'pending',
  attempts int NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  http_code int NULL,
  last_error text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agg_seq_unique UNIQUE (aggregate_id, seq)
);

CREATE INDEX idx_status_nextattempt ON webhooks_outbox (status, next_attempt_at);
CREATE INDEX idx_agg_seq ON webhooks_outbox (aggregate_id, seq);
```

> Prisma schema file mirrors these columns. Use `json`/`Json` type for `payload`.

---

## API Endpoints

### POST `/webhooks/enqueue`

Request body (JSON):

```json
{
  "aggregateId": "A-1",
  "seq": 0,
  "targetUrl": "http://localhost:8080/receiver",
  "payload": { "hello": "world" }
}
```

Behavior:

* Inserts a row with `status='pending'` and `next_attempt_at=now()`.
* Returns summary: `{ id, aggregateId, seq, status }`.
* 409 if `(aggregateId, seq)` already exists.

### GET `/webhooks/outbox`

Query: `?status=pending|delivering|delivered|dead&limit=50`

Returns a paginated list of outbox rows with metadata.

### POST `/webhooks/outbox/{id}/replay`

If row `status='dead'`, set `status='pending'`, `attempts=0`, `next_attempt_at=now()` and return updated row.

### POST `/receiver` (test-only receiver)

Simulates endpoints. Use headers to control behavior:

* `X-Mode: success | flaky | rate-limit | fail-400`
* `X-Aggregate-Id: <id>`

Semantics:

* `success` → 200
* `flaky` → first 2 requests for aggregate return 500, then 200
* `rate-limit` → 429 with `Retry-After: 2`
* `fail-400` → 400 (non-retryable)

Use the receiver for deterministic integration tests.

---

## Worker: `tick()`

The delivery worker is implemented as an exported `tick()` function so tests can call it deterministically. In production it can run on an interval or be a background process.

Algorithm (single tick):

1. Start a DB transaction.
2. Select due rows:

   ```sql
   SELECT * FROM webhooks_outbox
   WHERE status = 'pending' AND next_attempt_at <= now()
   ORDER BY aggregate_id, seq
   FOR UPDATE SKIP LOCKED
   LIMIT :batch
   ```
3. Apply ordering rule: for each `(aggregate_id, seq)` ensure `(aggregate_id, seq-1)` is `delivered` or missing. If not ready, skip that row.
4. Lease a row: update `status='delivering'` and `updated_at=now()` in the same transaction and commit.
5. For each leased row, perform HTTP POST to `target_url` with headers:

   * `Content-Type: application/json`
   * `X-Webhooks-Signature: t=<epoch_ms>, s=<hex(hmac_sha256(t + "." + body, HMAC_SECRET))>`
6. Handle response:

   * **2xx** → mark `delivered`, store `http_code`, clear `last_error`.
   * **408/429/5xx/network error** → increment `attempts`, compute `backoff`, set `status='pending'`, set `next_attempt_at = now() + backoff`. If `Retry-After` header present, use it when larger than computed backoff.
   * **4xx (except 408/429)** → mark `dead`, store `http_code` and `last_error`.
   * If `attempts >= WEBHOOK_MAX_ATTEMPTS` → mark `dead`.
7. Log a JSON structured log for each attempt:

   ```json
   { "id": "...", "aggregateId": "A-1", "seq": 0, "attempt": 3, "status": "pending", "httpCode": 500, "nextAttemptInMs": 2000 }
   ```

---

## Backoff strategy

Configurable via env vars:

* `WEBHOOK_BACKOFF_BASE_MS=1000`
* `WEBHOOK_BACKOFF_FACTOR=2.0`
* `WEBHOOK_BACKOFF_MAX_MS=300000`
* `WEBHOOK_BACKOFF_JITTER=0.10` (±10%)
* `WEBHOOK_MAX_ATTEMPTS=10`

Backoff formula:

```
raw = base_ms * (factor ** (attempts - 1))
clamped = min(raw, max_ms)
jittered = clamped * (1 + random.uniform(-jitter, +jitter))
```

If `Retry-After` header is present and `retry_after_seconds * 1000 > jittered`, use `Retry-After` instead.

---

## HMAC signing

Header format: `X-Webhooks-Signature: t=<epoch_ms>, s=<hex>`

Compute `s = hex(hmac_sha256(t + '.' + body, HMAC_SECRET))` where `body` is the exact JSON string sent. Receiver should re-compute and compare.

Env: `HMAC_SECRET=dev-secret`

---

## Concurrency and safety notes

* Use `FOR UPDATE SKIP LOCKED` when selecting pending rows to allow multiple workers safely processing in parallel.
* Lease state change (`pending` → `delivering`) must be done inside the same transaction as selecting the row.
* Ordering is enforced per aggregate by checking the previous `seq` state before leasing a row.

---

## Observability

* Structured logs per attempt (JSON recommended).
* Optional `/metrics` endpoint exposing counters: `webhook_delivered_total`, `webhook_retried_total`, `webhook_dead_total` (simple in-memory counters are acceptable for demo).

---

## Env / Configuration

```
PORT=3000
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/webhooks
HMAC_SECRET=dev-secret
WEBHOOK_MAX_ATTEMPTS=10
WEBHOOK_BACKOFF_BASE_MS=1000
WEBHOOK_BACKOFF_FACTOR=2
WEBHOOK_BACKOFF_MAX_MS=300000
WEBHOOK_BACKOFF_JITTER=0.1
```

---

## Docker Compose (example)

```yaml
version: '3.8'
services:
  db:
    image: postgres:15
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
      POSTGRES_DB: webhooks
    ports:
      - '5432:5432'
    volumes:
      - db-data:/var/lib/postgresql/data

volumes:
  db-data:
```

---

## Schema / Migrations

* Provide `prisma/schema.prisma` and run `npx prisma migrate dev --name init`.
* Or provide `schema.sql` (above) and run via `psql`.

---

## Tests (integration-oriented)

Tests are written with Jest and use either Testcontainers (recommended) or a local Postgres instance started via `docker-compose`.

Use deterministic `tick()` calls and a test receiver to simulate responses.

Planned tests:

1. **Retry then succeed**: enqueue `(A,0)` and receiver `flaky` → assert `delivered` with `attempts=3`.
2. **Fail-fast 400**: `fail-400` → assert `dead` after first attempt.
3. **429 with Retry-After**: `rate-limit` → worker respects `Retry-After` and retries after ~2s.
4. **Per-aggregate ordering**: enqueue `(A,1)` before `(A,0)` → `seq=1` waits until `seq=0` delivered.
5. **Replay DLQ**: mark dead, call `/webhooks/outbox/{id}/replay`, then set receiver `success`, tick → delivered.
6. **HMAC verification**: receiver asserts header signature matches.

Each test should reset DB state and use small backoff settings to speed tests (e.g., base 10ms and max 500ms).

---

## Run (development)

1. Start Postgres (docker-compose).
2. `npm install`
3. `npx prisma migrate deploy` or `npx prisma db push` (dev)
4. `npm run dev` (starts Express)
5. Use `POST /webhooks/enqueue` to add items and `npm run worker` or call `tick()` from an interval.

Example cURL flow:

```bash
# enqueue
curl -X POST http://localhost:3000/webhooks/enqueue \
  -H 'Content-Type: application/json' \
  -d '{"aggregateId":"A-1","seq":0,"targetUrl":"http://localhost:3000/receiver","payload":{"hello":"world"}}'

# inspect
curl http://localhost:3000/webhooks/outbox?status=pending

# force replay
curl -X POST http://localhost:3000/webhooks/outbox/<id>/replay
```

---

## Design decisions & trade-offs

* **Prisma + Postgres**: productivity and type-safety. Prisma `Json` maps cleanly to `jsonb`.
* **Worker as `tick()`**: makes tests deterministic and simpler than background timers during tests.
* **FOR UPDATE SKIP LOCKED**: safe row leasing for concurrency. If not available, an optimistic lease column can be used.
* **HMAC**: keeps payload integrity. Does not encrypt payloads in-flight — rely on TLS.
* **DLQ as `dead` state**: simple and queryable.

---

## Timebox plan (≤ 4 hours)

1. (30m) Schema + enqueue endpoint + basic DB plumbing
2. (45m) Happy-path delivery + receiver + HMAC header
3. (45m) Backoff & retry for 5xx and Retry-After handling
4. (30m) Ordering enforcement and `FOR UPDATE SKIP LOCKED`
5. (20m) DLQ + `/replay` endpoint
6. (30m) Tests (6 integration tests) and README polish

---

## Next steps / Enhancements

* Add observability (Prometheus metrics + proper structured logging integration).
* Add correlation IDs and distributed tracing.
* Add multi-tenant and auth around enqueue endpoints.
* Support batch delivery for many small events.

---

If you want, I can now scaffold the project files (Prisma schema, Express routes, `tick()` implementation, and a Jest test file) using this plan. Tell me to `scaffold` and I will generate the code files.
