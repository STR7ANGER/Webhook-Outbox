import { Request, Response } from 'express';
import { Status } from '@prisma/client';
import { listOutbox, replayDead } from '../services/outboxService';

export const listOutboxHandler = async (req: Request, res: Response) => {
  const { status, limit } = req.query;
  let parsedStatus: Status | undefined;

  if (status) {
    if (!Object.values(Status).includes(status as Status)) {
      return res.status(400).json({ error: 'invalid status' });
    }
    parsedStatus = status as Status;
  }

  const parsedLimit = limit ? Math.min(Number(limit), 100) : undefined;

  try {
    const rows = await listOutbox({
      status: parsedStatus,
      limit: parsedLimit,
    });
    res.json({ data: rows });
  } catch (error) {
    console.error('Error listing outbox', error);
    res.status(500).json({ error: 'internal_error' });
  }
};

export const replayHandler = async (req: Request, res: Response) => {
  const { id } = req.params;
  if (!id) {
    return res.status(400).json({ error: 'id is required' });
  }

  try {
    const row = await replayDead(id);
    res.json(row);
  } catch (error: any) {
    if (error.message?.includes('not dead')) {
      return res.status(400).json({ error: 'row must be dead to replay' });
    }
    res.status(404).json({ error: 'not_found' });
  }
};

