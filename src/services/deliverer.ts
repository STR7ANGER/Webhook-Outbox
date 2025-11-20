import axios from 'axios';
import { Status, WebhookOutbox } from '@prisma/client';
import { config } from '../config';
import { buildSignatureHeader } from '../lib/hmac';
import { computeBackoff } from '../lib/backoff';
import { leaseDueWebhooks, markDead, markDelivered, markPendingRetry } from './outboxService';

export type TickResult = {
  leased: number;
  delivered: number;
  retried: number;
  dead: number;
};

const shouldRetry = (status?: number): boolean => {
  if (!status) return true;
  if (status === 408 || status === 429) return true;
  if (status >= 500) return true;
  return false;
};

export const tick = async (): Promise<TickResult> => {
  const result: TickResult = { leased: 0, delivered: 0, retried: 0, dead: 0 };
  const rows = await leaseDueWebhooks(config.worker.batchSize);
  result.leased = rows.length;

  for (const row of rows) {
    try {
      await deliver(row);
      result.delivered += 1;
    } catch (err) {
      if (err instanceof RetryableError) {
        result.retried += 1;
      } else if (err instanceof DeadError) {
        result.dead += 1;
      } else {
        console.error('Unexpected error while delivering', err);
      }
    }
  }

  return result;
};

class RetryableError extends Error {}
class DeadError extends Error {}

const deliver = async (row: WebhookOutbox): Promise<void> => {
  const body = JSON.stringify(row.payload);
  try {
    const response = await axios.post(row.targetUrl, row.payload, {
      headers: {
        'Content-Type': 'application/json',
        'X-Webhooks-Signature': buildSignatureHeader(body, config.hmacSecret),
        'X-Aggregate-Id': row.aggregateId,
      },
      timeout: 10000,
      validateStatus: () => true,
    });

    await handleResponse(row, response.status, response.headers?.['retry-after']);
  } catch (error) {
    if (error instanceof RetryableError || error instanceof DeadError) {
      throw error;
    }
    const isAxiosErr = axios.isAxiosError(error);
    const status = isAxiosErr ? error.response?.status : undefined;
    const retryAfter = isAxiosErr ? error.response?.headers?.['retry-after'] : undefined;
    const message = error instanceof Error ? error.message : 'unknown error';
    await handleResponse(row, status, retryAfter, message);
  }
};

const handleResponse = async (
  row: WebhookOutbox,
  status: number | undefined,
  retryAfterHeader?: string,
  errorMessage?: string,
) => {
  const log = {
    id: row.id,
    aggregateId: row.aggregateId,
    seq: row.seq,
    attempt: row.attempts + 1,
    status,
  };

  if (status && status >= 200 && status < 300) {
    await markDelivered(row.id, status, row.attempts + 1);
    console.log(JSON.stringify({ ...log, outcome: Status.delivered }));
    return;
  }

  if (shouldRetry(status)) {
    const attempt = row.attempts + 1;
    if (attempt >= config.worker.maxAttempts) {
      await markDead(row.id, status ?? null, errorMessage ?? `HTTP ${status ?? 'error'}`);
      console.log(JSON.stringify({ ...log, outcome: Status.dead, reason: 'max_attempts' }));
      throw new DeadError('max attempts reached');
    }

    const backoffMs = computeBackoff(attempt, {
      baseMs: config.worker.backoffBaseMs,
      factor: config.worker.backoffFactor,
      maxMs: config.worker.backoffMaxMs,
      jitter: config.worker.backoffJitter,
    });
    const retryAfterMs = parseRetryAfter(retryAfterHeader);
    const delayMs = Math.max(backoffMs, retryAfterMs ?? 0);
    const nextAttemptAt = new Date(Date.now() + delayMs);

    await markPendingRetry(row.id, nextAttemptAt, status ?? null, errorMessage ?? `HTTP ${status ?? 'error'}`);
    console.log(
      JSON.stringify({
        ...log,
        outcome: Status.pending,
        nextAttemptInMs: delayMs,
      }),
    );
    throw new RetryableError('retry scheduled');
  }

  await markDead(row.id, status ?? null, errorMessage ?? `HTTP ${status ?? 'error'}`);
  console.log(JSON.stringify({ ...log, outcome: Status.dead }));
  throw new DeadError('non retryable error');
};

const parseRetryAfter = (value?: string): number | undefined => {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) {
    return seconds * 1000;
  }
  const date = Date.parse(value);
  if (Number.isFinite(date)) {
    return Math.max(date - Date.now(), 0);
  }
  return undefined;
};

