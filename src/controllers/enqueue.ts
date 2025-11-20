import { Request, Response } from 'express';
import { enqueueWebhook } from '../services/outboxService';

export const enqueueHandler = async (req: Request, res: Response) => {
  const { aggregateId, seq, targetUrl, payload } = req.body ?? {};

  if (!aggregateId || typeof aggregateId !== 'string') {
    return res.status(400).json({ error: 'aggregateId is required' });
  }
  if (typeof seq !== 'number' || seq < 0) {
    return res.status(400).json({ error: 'seq must be a non-negative number' });
  }
  if (!targetUrl || typeof targetUrl !== 'string') {
    return res.status(400).json({ error: 'targetUrl is required' });
  }
  if (payload === undefined) {
    return res.status(400).json({ error: 'payload is required' });
  }

  try {
    const row = await enqueueWebhook({ aggregateId, seq, targetUrl, payload });
    return res.status(201).json({
      id: row.id,
      aggregateId: row.aggregateId,
      seq: row.seq,
      status: row.status,
    });
  } catch (error: any) {
    if (error.code === 'P2002') {
      return res.status(409).json({ error: 'aggregateId + seq already exist' });
    }
    console.error('Error enqueuing webhook', error);
    return res.status(500).json({ error: 'internal_error' });
  }
};

