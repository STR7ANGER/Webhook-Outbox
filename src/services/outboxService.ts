import { Prisma, Status, WebhookOutbox } from '@prisma/client';
import { prisma } from '../db';

export type EnqueueParams = {
  aggregateId: string;
  seq: number;
  targetUrl: string;
  payload: Prisma.InputJsonValue;
};

export type ListParams = {
  status?: Status;
  limit?: number;
};

export const enqueueWebhook = async (input: EnqueueParams): Promise<WebhookOutbox> => {
  return prisma.webhookOutbox.create({
    data: {
      aggregateId: input.aggregateId,
      seq: input.seq,
      targetUrl: input.targetUrl,
      payload: input.payload,
    },
  });
};

export const listOutbox = async ({ status, limit = 50 }: ListParams): Promise<WebhookOutbox[]> => {
  return prisma.webhookOutbox.findMany({
    where: status ? { status } : undefined,
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
};

export const replayDead = async (id: string): Promise<WebhookOutbox> => {
  const row = await prisma.webhookOutbox.findUnique({ where: { id } });
  if (!row || row.status !== Status.dead) {
    throw new Error('Row not found or not dead');
  }

  return prisma.webhookOutbox.update({
    where: { id },
    data: {
      status: Status.pending,
      attempts: 0,
      nextAttemptAt: new Date(),
      lastError: null,
    },
  });
};

export const leaseDueWebhooks = async (batchSize: number): Promise<WebhookOutbox[]> => {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<WebhookOutbox[]>`
      SELECT *
      FROM "WebhookOutbox"
      WHERE status = 'pending'
        AND "nextAttemptAt" <= NOW()
      ORDER BY "aggregateId", "seq"
      FOR UPDATE SKIP LOCKED
      LIMIT ${batchSize}
    `;

    const readyRows: WebhookOutbox[] = [];
    for (const row of rows) {
      const prev = await tx.webhookOutbox.findFirst({
        where: {
          aggregateId: row.aggregateId,
          seq: row.seq - 1,
        },
        select: { status: true },
      });

      if (row.seq > 0 && prev && prev.status !== Status.delivered) {
        continue;
      }

      const updated = await tx.webhookOutbox.update({
        where: { id: row.id },
        data: {
          status: Status.delivering,
          updatedAt: new Date(),
        },
      });

      readyRows.push(updated);
    }

    return readyRows;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
};

export const markDelivered = (id: string, httpCode: number, attempts: number): Promise<WebhookOutbox> => {
  return prisma.webhookOutbox.update({
    where: { id },
    data: {
      status: Status.delivered,
      httpCode,
      attempts,
      lastError: null,
      updatedAt: new Date(),
    },
  });
};

export const markPendingRetry = (
  id: string,
  nextAttemptAt: Date,
  httpCode: number | null,
  error: string,
): Promise<WebhookOutbox> => {
  return prisma.webhookOutbox.update({
    where: { id },
    data: {
      status: Status.pending,
      attempts: { increment: 1 },
      nextAttemptAt,
      httpCode,
      lastError: error,
      updatedAt: new Date(),
    },
  });
};

export const markDead = (id: string, httpCode: number | null, error: string): Promise<WebhookOutbox> => {
  return prisma.webhookOutbox.update({
    where: { id },
    data: {
      status: Status.dead,
      attempts: { increment: 1 },
      httpCode,
      lastError: error,
      updatedAt: new Date(),
    },
  });
};

