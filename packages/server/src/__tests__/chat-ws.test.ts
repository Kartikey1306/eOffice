import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { WebSocket } from 'ws';
import { setupChat } from '../services/chat';
import { createToken } from '../middleware/auth';

let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer();
  setupChat(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws/chat`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** Open a socket, send `join`, and report how the server answered. */
function joinChat(url: string, join: Record<string, unknown>): Promise<{ closeCode?: number; joined?: any }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error('no reply from /ws/chat'));
    }, 3000);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'join', ...join })));
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'joined') {
        clearTimeout(timer);
        ws.close();
        resolve({ joined: msg });
      }
    });
    ws.on('close', (code) => {
      clearTimeout(timer);
      resolve({ closeCode: code });
    });
    ws.on('error', () => {
      /* a refused connection is reported through 'close' */
    });
  });
}

describe('/ws/chat authentication', () => {
  it('closes a connection that has no token', async () => {
    const res = await joinChat(base, { userId: 'alice', userName: 'Alice', channelId: 'general' });
    expect(res.joined).toBeUndefined();
    expect(res.closeCode).toBe(4001);
  });

  it('closes a connection whose token is not valid', async () => {
    const res = await joinChat(`${base}?token=not.a.token`, { channelId: 'general' });
    expect(res.joined).toBeUndefined();
    expect(res.closeCode).toBe(4001);
  });

  it('closes a connection whose token has expired', async () => {
    const expired = createToken({ id: 'u-1', username: 'alice' }, -1000);
    const res = await joinChat(`${base}?token=${expired}`, { channelId: 'general' });
    expect(res.joined).toBeUndefined();
    expect(res.closeCode).toBe(4001);
  });

  it('lets a signed-in user join, as the identity in the token', async () => {
    const token = createToken({ id: 'u-1', username: 'alice', email: 'a@example.com', role: 'user' });
    // The client claims to be someone else; the server must use the token.
    const res = await joinChat(`${base}?token=${token}`, {
      userId: 'admin',
      userName: 'Administrator',
      channelId: 'general',
    });
    expect(res.closeCode).toBeUndefined();
    expect(res.joined.userId).toBe('u-1');
    expect(res.joined.users).toEqual([{ id: 'u-1', name: 'alice', status: 'online' }]);
  });
});
