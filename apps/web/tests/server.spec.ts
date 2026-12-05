import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { ServerBuild } from 'react-router';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM server module without type declarations
import { createServerApp } from '../server.mjs';

/** Smallest server build with one route whose action records each call. */
const actionCalls: string[] = [];
const build = {
  entry: {
    module: {
      default: () => new Response('<!doctype html>', { status: 200 }),
    },
  },
  routes: {
    root: {
      id: 'root',
      path: '',
      module: { default: () => null },
    },
    'routes/thing': {
      id: 'routes/thing',
      parentId: 'root',
      path: 'thing',
      module: {
        default: () => null,
        action: async ({ request }: { request: Request }) => {
          actionCalls.push(request.url);
          return { ok: true };
        },
      },
    },
  },
  assets: {
    entry: { module: '/entry.js', imports: [] },
    routes: {},
    url: '/manifest.js',
    version: '1',
  },
  publicPath: '/',
  assetsBuildDirectory: 'build/client',
  future: {},
  ssr: true,
  isSpaMode: false,
  prerender: [],
  routeDiscovery: { mode: 'lazy', manifestPath: '/__manifest' },
} as unknown as ServerBuild;

function post(
  server: Server,
  path: string,
  headers: Record<string, string>,
): Promise<number> {
  const { port } = server.address() as AddressInfo;
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          ...headers,
        },
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      },
    );
    req.on('error', reject);
    req.end('intent=x');
  });
}

function listen(trustProxy?: string | boolean): Promise<Server> {
  const app = createServerApp({
    build,
    publicDir: '',
    log: false,
    mode: 'production',
    ...(trustProxy === undefined ? {} : { trustProxy }),
  });
  return new Promise((resolve) => {
    const server: Server = app.listen(0, '127.0.0.1', () => resolve(server));
  });
}

/** Headers Traefik sets after terminating TLS for https://example.test. */
const proxied = {
  host: 'example.test',
  'x-forwarded-host': 'example.test',
  'x-forwarded-proto': 'https',
};

describe('production server behind a TLS-terminating proxy', () => {
  let server: Server;
  beforeAll(async () => {
    server = await listen();
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it('lets a same-site single-fetch POST reach the route action', async () => {
    actionCalls.length = 0;
    const status = await post(server, '/thing.data', {
      ...proxied,
      origin: 'https://example.test',
    });
    expect(status).toBe(200);
    expect(actionCalls).toEqual(['https://example.test/thing']);
  });

  it('lets a same-site document POST reach the route action', async () => {
    actionCalls.length = 0;
    const status = await post(server, '/thing', {
      ...proxied,
      origin: 'https://example.test',
    });
    expect(status).not.toBe(400);
    expect(actionCalls).toHaveLength(1);
  });

  it('rejects a cross-site POST', async () => {
    actionCalls.length = 0;
    const status = await post(server, '/thing.data', {
      ...proxied,
      origin: 'https://evil.test',
    });
    expect([400, 403]).toContain(status);
    expect(actionCalls).toHaveLength(0);
  });
});

describe('production server without a trusted proxy', () => {
  let server: Server;
  beforeAll(async () => {
    server = await listen(false);
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it('ignores X-Forwarded-* from untrusted peers', async () => {
    actionCalls.length = 0;
    const status = await post(server, '/thing.data', {
      ...proxied,
      origin: 'https://example.test',
    });
    expect([400, 403]).toContain(status);
    expect(actionCalls).toHaveLength(0);
  });
});

describe('default trusted proxies', () => {
  // Traefik reaches the container over a private Docker network. Anything
  // public must never be trusted, or clients could spoof X-Forwarded-*.
  const trusted = createServerApp({
    build,
    publicDir: '',
    log: false,
    mode: 'production',
  }).get('trust proxy fn') as (addr: string, hop: number) => boolean;

  it.each([
    '127.0.0.1',
    '::1',
    '10.0.1.2',
    '172.18.0.3',
    '192.168.1.1',
    'fd00::1',
  ])('trusts the private address %s', (addr) =>
    expect(trusted(addr, 0)).toBe(true),
  );

  it.each(['203.0.113.5', '8.8.8.8', '2001:db8::1'])(
    'does not trust the public address %s',
    (addr) => expect(trusted(addr, 0)).toBe(false),
  );
});
