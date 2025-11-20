export type BackoffConfig = {
  baseMs: number;
  factor: number;
  maxMs: number;
  jitter: number;
};

export const computeBackoff = (attempt: number, cfg: BackoffConfig): number => {
  const raw = cfg.baseMs * Math.pow(cfg.factor, Math.max(attempt - 1, 0));
  const clamped = Math.min(raw, cfg.maxMs);
  const jitterFactor = 1 + (Math.random() * 2 - 1) * cfg.jitter;
  return Math.round(clamped * jitterFactor);
};

