import http from 'http';
import type { AddressInfo } from 'net';
import { createApp } from '../../src/app';

export const startTestServer = async () => {
  const app = createApp();
  const server = http.createServer(app);

  await new Promise<void>((resolve) => {
    server.listen(0, resolve);
  });

  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return { app, server, baseUrl };
};

export const stopTestServer = async (server: http.Server) => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
};

