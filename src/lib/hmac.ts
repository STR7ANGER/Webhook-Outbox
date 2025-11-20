import crypto from 'crypto';

export const buildSignatureHeader = (body: string, secret: string): string => {
  const timestamp = Date.now();
  const payload = `${timestamp}.${body}`;
  const signature = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return `t=${timestamp}, s=${signature}`;
};

export const verifySignature = (body: string, header: string, secret: string): boolean => {
  const parts = Object.fromEntries(
    header
      .split(',')
      .map((kv) => kv.trim())
      .map((kv) => kv.split('=').map((p) => p.trim())),
  ) as Record<string, string>;

  if (!parts.t || !parts.s) {
    return false;
  }

  const payload = `${parts.t}.${body}`;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(parts.s), Buffer.from(expected));
};

