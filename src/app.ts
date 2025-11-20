import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { enqueueHandler } from './controllers/enqueue';
import { listOutboxHandler, replayHandler } from './controllers/outbox';
import { receiverRouter } from './receivers/receiver';

export const createApp = () => {
  const app = express();

  app.use(
    express.json({
      verify: (req: Request, _res: Response, buf: Buffer) => {
        (req as Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    }),
  );

  app.get('/healthz', (_req, res) => res.json({ ok: true }));
  app.post('/webhooks/enqueue', wrap(enqueueHandler));
  app.get('/webhooks/outbox', wrap(listOutboxHandler));
  app.post('/webhooks/outbox/:id/replay', wrap(replayHandler));
  app.use(receiverRouter);

  return app;
};

const wrap =
  (handler: (req: Request, res: Response, next?: NextFunction) => Promise<any> | void) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await handler(req, res, next);
    } catch (error) {
      next(error);
    }
  };

