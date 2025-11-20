import dotenv from 'dotenv';
import axios from 'axios';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';

dotenv.config({ path: process.env.DOTENV_PATH || '.env' });

const prisma = new PrismaClient();

type TestContext = {
  webhookId?: string;
  aggregateId?: string;
  seq?: number;
};

type TestCase = {
  name: string;
  run: (ctx: TestContext) => Promise<void>;
};

const baseUrl = process.env.API_BASE_URL ?? 'http://localhost:3100';

const tests: TestCase[] = [
  {
    name: 'POST /webhooks/enqueue',
    run: async (ctx) => {
      ctx.aggregateId = `agg-${randomUUID()}`;
      ctx.seq = 0;
      const res = await axios.post(`${baseUrl}/webhooks/enqueue`, {
        aggregateId: ctx.aggregateId,
        seq: ctx.seq,
        targetUrl: `${baseUrl}/receiver`,
        payload: { hello: 'world' },
      });
      if (res.status !== 201) {
        throw new Error(`Expected 201, got ${res.status}`);
      }
      ctx.webhookId = res.data.id;
    },
  },
  {
    name: 'GET /webhooks/outbox',
    run: async (ctx) => {
      const res = await axios.get(`${baseUrl}/webhooks/outbox`, { params: { limit: 10 } });
      if (res.status !== 200) {
        throw new Error(`Expected 200, got ${res.status}`);
      }
      const found = res.data?.data?.find((row: any) => row.id === ctx.webhookId);
      if (!found) {
        throw new Error('Newly enqueued row not returned');
      }
    },
  },
  {
    name: 'POST /webhooks/outbox/:id/replay',
    run: async (ctx) => {
      if (!ctx.webhookId) {
        throw new Error('Missing webhookId in context');
      }
      await prisma.webhookOutbox.update({
        where: { id: ctx.webhookId },
        data: {
          status: 'dead',
          attempts: 5,
          lastError: 'forced dead for replay test',
        },
      });

      const res = await axios.post(`${baseUrl}/webhooks/outbox/${ctx.webhookId}/replay`);
      if (res.status !== 200) {
        throw new Error(`Expected 200, got ${res.status}`);
      }
      if (res.data.status !== 'pending' || res.data.attempts !== 0) {
        throw new Error('Replay did not reset state');
      }
    },
  },
];

const run = async () => {
  const ctx: TestContext = {};
  const results: { name: string; ok: boolean; error?: string }[] = [];

  for (const test of tests) {
    try {
      await test.run(ctx);
      results.push({ name: test.name, ok: true });
      console.log(`✅ PASS: ${test.name}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      results.push({ name: test.name, ok: false, error: message });
      console.error(`❌ FAIL: ${test.name} – ${message}`);
      break;
    }
  }

  await prisma.$disconnect();

  const failed = results.find((r) => !r.ok);
  if (failed) {
    process.exitCode = 1;
  } else {
    console.log('\nAll endpoint checks passed.');
  }
};

run().catch((err) => {
  console.error('Unexpected error during endpoint checks', err);
  prisma.$disconnect().finally(() => process.exit(1));
});

