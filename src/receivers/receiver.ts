import { Router, Request, Response } from 'express';
import { verifySignature } from '../lib/hmac';
import { config } from '../config';

const router = Router();
const flakyState = new Map<string, number>();

router.post('/receiver', (req: Request, res: Response) => {
  const mode =
    (req.header('x-mode') ??
      (req.query.mode ? String(req.query.mode) : undefined) ??
      'success').toLowerCase();
  const aggregateId = req.header('x-aggregate-id') ?? 'unknown';
  const signature = req.header('x-webhooks-signature');
  const rawBody = (req as any).rawBody;

  if (!signature || !rawBody || !verifySignature(rawBody, signature, config.hmacSecret)) {
    return res.status(400).json({ error: 'invalid signature' });
  }

  switch (mode) {
    case 'success':
      return res.json({ ok: true });
    case 'flaky': {
      const key = `${aggregateId}`;
      const attempts = flakyState.get(key) ?? 0;
      flakyState.set(key, attempts + 1);
      if (attempts < 2) {
        return res.status(500).json({ error: 'temporary failure' });
      }
      return res.json({ ok: true });
    }
    case 'rate-limit':
      res.setHeader('Retry-After', '2');
      return res.status(429).json({ error: 'rate_limited' });
    case 'fail-400':
      return res.status(400).json({ error: 'bad_request' });
    default:
      return res.json({ ok: true, mode });
  }
});

export const receiverRouter = router;

