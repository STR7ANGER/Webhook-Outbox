# Webhook Outbox

This project implements a production-style webhook outbox with ordered delivery, retries based on exponential backoff, DLQ (dead-letter queue) replay, and HMAC signing.

## Prerequisites

- Node.js 20+
- Docker (for Postgres via `docker-compose`)

## Getting Started

```bash
cp env.example .env
docker compose up -d db
npm install
npx prisma migrate dev --name init
npm run dev
```

Run the worker tick ad-hoc:

```bash
npm run worker:tick
```

## Tests

```bash
npm run dev
npm run check:endpoints #For Checking
```

## Start

```bash
docker compose up -d db-test
npm run test
```

## Key Features

- `POST /webhooks/enqueue`
- `GET /webhooks/outbox`
- `POST /webhooks/outbox/:id/replay`
- Test receiver at `POST /receiver` with signature verification and behavior modes (`success`, `flaky`, `rate-limit`, `fail-400`).
- Worker `tick()` leases rows using `FOR UPDATE SKIP LOCKED`, enforces per-aggregate ordering, and applies exponential backoff with jitter and Retry-After support.

