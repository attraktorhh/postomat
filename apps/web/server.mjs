// Production HTTP server for the web app (replaces `react-router-serve`).
//
// Why our own server: Coolify's Traefik terminates TLS and forwards plain HTTP.
// `react-router-serve` runs Express without `trust proxy`, so React Router saw
// `http://<host>/…` while browsers send `Origin: https://<host>`. React Router's
// built-in CSRF check then rejected every POST with 400. Here we trust the
// `X-Forwarded-*` headers – but only from proxies on loopback or private
// networks (Traefik reaches the container over the Docker network). A client
// that connects directly from the internet cannot spoof them.
//
// Usage: node server.mjs [build/server/index.js]   (PORT, default 3000; HOST)
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequestHandler } from '@react-router/express';
import compression from 'compression';
import express from 'express';
import morgan from 'morgan';

/** Proxy addresses whose `X-Forwarded-*` headers are believed. */
export const TRUSTED_PROXIES = 'loopback, uniquelocal';

/**
 * Express app serving the React Router build: hashed assets with a long
 * immutable cache, other client files, `public/`, then the request handler.
 *
 * @param {{
 *   build: import('react-router').ServerBuild,
 *   assetsDir?: string,
 *   publicDir?: string,
 *   trustProxy?: string | boolean,
 *   mode?: string,
 *   log?: boolean,
 * }} options
 */
export function createServerApp({
  build,
  assetsDir,
  publicDir = 'public',
  trustProxy = TRUSTED_PROXIES,
  mode = process.env.NODE_ENV ?? 'production',
  log = true,
}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);
  app.use(compression());
  if (assetsDir) {
    const publicPath = build.publicPath ?? '/';
    app.use(
      path.posix.join(publicPath, 'assets'),
      express.static(path.join(assetsDir, 'assets'), {
        immutable: true,
        maxAge: '1y',
      }),
    );
    app.use(publicPath, express.static(assetsDir));
  }
  if (publicDir) app.use(express.static(publicDir, { maxAge: '1h' }));
  if (log) app.use(morgan('tiny'));
  app.all('*', createRequestHandler({ build, mode }));
  return app;
}

async function main() {
  process.env.NODE_ENV = process.env.NODE_ENV ?? 'production';
  const buildPath = path.resolve(process.argv[2] ?? 'build/server/index.js');
  const build = await import(pathToFileURL(buildPath).href);
  // Like react-router-serve: `assetsBuildDirectory` is relative to the app dir.
  const assetsDir = path.resolve(build.assetsBuildDirectory ?? 'build/client');
  const app = createServerApp({ build, assetsDir });
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  const server = app.listen(port, host, () => {
    console.log(`[postomat-web] listening on http://${host}:${port}`);
  });
  // Stop accepting requests, let running ones finish, then exit. Idle
  // keep-alive connections (Traefik) and the DB pool would otherwise keep the
  // process alive until Docker kills it.
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.once(signal, () => {
      server.close((err) => {
        if (err) console.error(err);
        process.exit(err ? 1 : 0);
      });
      server.closeIdleConnections();
      setTimeout(() => process.exit(0), 8000).unref();
    });
  }
}

// Compare real paths: Node resolves symlinks in import.meta.url but not in argv.
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  await main();
}
