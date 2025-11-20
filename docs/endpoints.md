# API Endpoints

Base URL defaults to `http://localhost:3000`.

## POST `/webhooks/enqueue`

Enqueue a webhook for delivery.

### Request Body
```json
{
  "aggregateId": "A-1",
  "seq": 0,
  "targetUrl": "http://localhost:3000/receiver",
  "payload": { "hello": "world" }
}
```

### Success Response (201)
```json
{
  "id": "uuid",
  "aggregateId": "A-1",
  "seq": 0,
  "status": "pending"
}
```

### Error Responses
- `400` missing/invalid fields
- `409` duplicate `(aggregateId, seq)`

---

## GET `/webhooks/outbox`

List outbox records with optional filters.

### Query Parameters
- `status` (optional): `pending | delivering | delivered | dead`
- `limit` (optional, default 50, max 100)

### Success Response (200)
```json
{
  "data": [
    {
      "id": "uuid",
      "aggregateId": "A-1",
      "seq": 0,
      "targetUrl": "http://...",
      "payload": {},
      "status": "pending",
      "attempts": 0,
      "nextAttemptAt": "2025-11-20T14:00:00.000Z",
      "httpCode": null,
      "lastError": null,
      "createdAt": "2025-11-20T14:00:00.000Z",
      "updatedAt": "2025-11-20T14:00:00.000Z"
    }
  ]
}
```

---

## POST `/webhooks/outbox/:id/replay`

Reset a `dead` webhook back to `pending` for replay.

### Path Parameters
- `id`: UUID of the outbox row

### Success Response (200)
```json
{
  "id": "uuid",
  "aggregateId": "A-1",
  "seq": 0,
  "status": "pending",
  "attempts": 0,
  "nextAttemptAt": "2025-11-20T14:00:00.000Z",
  "updatedAt": "2025-11-20T14:00:00.000Z"
}
```

### Error Responses
- `400` if row is not `dead`
- `404` if row does not exist

---

## POST `/receiver`

Test-only endpoint that validates HMAC signatures and simulates behaviors.

### Headers
- `X-Mode` (`success | flaky | rate-limit | fail-400`), default `success`
- `X-Aggregate-Id`: arbitrary string used for flaky counters
- `X-Webhooks-Signature`: automatically produced by the service

### Success Response (200)
```json
{ "ok": true }
```

### Error Responses
- `400` invalid signature or `fail-400` mode
- `429` `rate-limit` mode (with `Retry-After: 2`)
- `500` initial attempts in `flaky` mode

