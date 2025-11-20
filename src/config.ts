import dotenv from 'dotenv';

dotenv.config({ path: process.env.NODE_ENV === 'test' ? 'env.test' : undefined });

const required = ['DATABASE_URL', 'HMAC_SECRET'];
for (const key of required) {
  if (!process.env[key]) {
    throw new Error(`Missing required env var: ${key}`);
  }
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: process.env.DATABASE_URL as string,
  hmacSecret: process.env.HMAC_SECRET as string,
  worker: {
    maxAttempts: Number(process.env.WEBHOOK_MAX_ATTEMPTS ?? 10),
    backoffBaseMs: Number(process.env.WEBHOOK_BACKOFF_BASE_MS ?? 1000),
    backoffFactor: Number(process.env.WEBHOOK_BACKOFF_FACTOR ?? 2),
    backoffMaxMs: Number(process.env.WEBHOOK_BACKOFF_MAX_MS ?? 300000),
    backoffJitter: Number(process.env.WEBHOOK_BACKOFF_JITTER ?? 0.1),
    batchSize: Number(process.env.WEBHOOK_BATCH_SIZE ?? 25),
  },
};

