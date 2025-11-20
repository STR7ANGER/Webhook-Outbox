import request from 'supertest';
import { prisma } from '../../src/db';
import { tick } from '../../src/services/deliverer';
import { startTestServer, stopTestServer } from '../fixtures/server';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('Webhook Outbox integration', () => {
  let app: request.SuperTest<request.Test>;
  let baseUrl: string;
  let server: Awaited<ReturnType<typeof startTestServer>>['server'];

  beforeAll(async () => {
    const started = await startTestServer();
    server = started.server;
    baseUrl = started.baseUrl;
    app = request(started.app) as unknown as request.SuperTest<request.Test>;
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await stopTestServer(server);
  });

  beforeEach(async () => {
    await prisma.webhookOutbox.deleteMany();
  });

  it('retries flaky receiver then succeeds', async () => {
    await enqueue(app, {
      aggregateId: 'A-1',
      seq: 0,
      targetUrl: `${baseUrl}/receiver?mode=flaky`,
    });

    await tick();
    await wait(30);
    await tick();
    await wait(30);
    await tick();

    const row = await prisma.webhookOutbox.findFirst({ where: { aggregateId: 'A-1', seq: 0 } });
    expect(row?.status).toBe('delivered');
    expect(row?.attempts).toBe(3);
  });

  it('marks 4xx fail-fast as dead', async () => {
    await enqueue(app, {
      aggregateId: 'B-1',
      seq: 0,
      targetUrl: `${baseUrl}/receiver?mode=fail-400`,
    });

    await tick();

    const row = await prisma.webhookOutbox.findFirst({ where: { aggregateId: 'B-1', seq: 0 } });
    expect(row?.status).toBe('dead');
    expect(row?.httpCode).toBe(400);
    expect(row?.attempts).toBe(1);
  });

  it('respects Retry-After header', async () => {
    await enqueue(app, {
      aggregateId: 'C-1',
      seq: 0,
      targetUrl: `${baseUrl}/receiver?mode=rate-limit`,
    });

    await tick();

    const row = await prisma.webhookOutbox.findFirst({ where: { aggregateId: 'C-1', seq: 0 } });
    expect(row?.status).toBe('pending');
    const delay = (row?.nextAttemptAt?.getTime() ?? 0) - Date.now();
    expect(delay).toBeGreaterThanOrEqual(1900);
  });

  it('enforces per-aggregate ordering', async () => {
    await enqueue(app, {
      aggregateId: 'D-1',
      seq: 1,
      targetUrl: `${baseUrl}/receiver`,
    });
    await enqueue(app, {
      aggregateId: 'D-1',
      seq: 0,
      targetUrl: `${baseUrl}/receiver`,
    });

    await tick();
    await wait(20);
    const afterFirst = await prisma.webhookOutbox.findMany({
      where: { aggregateId: 'D-1' },
      orderBy: { seq: 'asc' },
    });
    expect(afterFirst[0]?.status).toBe('delivered');
    expect(afterFirst[1]?.status).toBe('pending');

    await tick();
    const finalRows = await prisma.webhookOutbox.findMany({
      where: { aggregateId: 'D-1' },
      orderBy: { seq: 'asc' },
    });
    expect(finalRows[1]?.status).toBe('delivered');
  });
});

const enqueue = (
  app: request.SuperTest<request.Test>,
  data: { aggregateId: string; seq: number; targetUrl: string },
) => {
  return app
    .post('/webhooks/enqueue')
    .send({
      ...data,
      payload: { hello: 'world' },
    })
    .expect(201);
};

