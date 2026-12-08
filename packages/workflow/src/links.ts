import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { FetchLike } from '@postomat/core';

/**
 * Reads the links in a member's message ("Alle Infos hier: https://…") so the
 * AI can take date, place and topic from the page. Only the head of the page
 * counts (title, description, schema.org Event data), at most a few hundred
 * characters: the local model reads about 4 tokens per second, so a full page
 * would add minutes to every answer.
 */

const URL_RE = /\bhttps?:\/\/[^\s<>"'„“”)]+/giu;
const MAX_LINKS = 2;
const MAX_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 5000;
/** Characters per link handed to the AI. */
const MAX_CHARS = 500;

export const linksIn = (text: string): string[] =>
  [...new Set(text.match(URL_RE) ?? [])]
    .map((u) => u.replace(/[.,;:!?]+$/u, ''))
    .slice(0, MAX_LINKS);

export type ResolveHost = (host: string) => Promise<string[]>;

const resolveHost: ResolveHost = async (host) =>
  (await lookup(host, { all: true })).map((a) => a.address);

/** Loopback, private, link-local and other addresses that are not the internet. */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
  if (mapped) return isPrivateAddress(mapped[1]);
  return (
    v6 === '::' ||
    v6 === '::1' ||
    v6.startsWith('fc') ||
    v6.startsWith('fd') ||
    v6.startsWith('fe80') ||
    v6.startsWith('ff')
  );
}

/** Only public http(s) hosts: the bot must not reach into its own network. */
async function isPublicUrl(url: URL, resolve: ResolveHost): Promise<boolean> {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  if (url.username || url.password) return false;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return false;
  try {
    const addresses = isIP(host) ? [host] : await resolve(host);
    return addresses.length > 0 && !addresses.some(isPrivateAddress);
  } catch {
    return false;
  }
}

async function readCapped(res: Response): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  void reader.cancel().catch(() => undefined);
  return new TextDecoder('utf-8', { fatal: false }).decode(
    Buffer.concat(chunks).subarray(0, MAX_BYTES),
  );
}

async function fetchHtml(
  start: string,
  fetch: FetchLike,
  resolve: ResolveHost,
): Promise<string | null> {
  let url: URL;
  try {
    url = new URL(start);
  } catch {
    return null;
  }
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    // Every hop is checked: a public page may redirect into the local network.
    if (!(await isPublicUrl(url, resolve))) return null;
    const res = await fetch(url, {
      redirect: 'manual',
      signal,
      headers: {
        accept: 'text/html,application/xhtml+xml',
        'user-agent': 'Mozilla/5.0 (compatible; Postomat link preview)',
      },
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      void res.body?.cancel().catch(() => undefined);
      if (!location) return null;
      url = new URL(location, url);
      continue;
    }
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !/html/i.test(type)) {
      void res.body?.cancel().catch(() => undefined);
      return null;
    }
    return readCapped(res);
  }
  return null;
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  bdquo: '„',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  auml: 'ä',
  ouml: 'ö',
  uuml: 'ü',
  Auml: 'Ä',
  Ouml: 'Ö',
  Uuml: 'Ü',
  szlig: 'ß',
  euro: '€',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/giu, (m, e: string) => {
    if (e[0] === '#') {
      const n =
        e[1] === 'x' || e[1] === 'X'
          ? parseInt(e.slice(2), 16)
          : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

const clean = (s: unknown): string =>
  typeof s === 'string'
    ? decodeEntities(s.replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim()
    : '';

function metaContent(html: string, names: string[]): string {
  for (const tag of html.match(/<meta\b[^>]*>/giu) ?? []) {
    const key = /\b(?:property|name)\s*=\s*["']([^"']+)["']/iu.exec(tag)?.[1];
    if (!key || !names.includes(key.toLowerCase())) continue;
    const content =
      /\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/iu.exec(tag);
    const v = clean(content?.[1] ?? content?.[2]);
    if (v) return v;
  }
  return '';
}

type Json = Record<string, unknown>;

/** schema.org Event objects anywhere in the page's JSON-LD. */
function jsonLdEvents(html: string): Json[] {
  const events: Json[] = [];
  const visit = (v: unknown) => {
    if (Array.isArray(v)) return v.forEach(visit);
    if (!v || typeof v !== 'object') return;
    const o = v as Json;
    const t = o['@type'];
    const types = Array.isArray(t) ? t : [t];
    if (types.some((x) => typeof x === 'string' && /Event$/.test(x)))
      events.push(o);
    if (o['@graph']) visit(o['@graph']);
  };
  for (const m of html.matchAll(
    /<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/giu,
  )) {
    try {
      visit(JSON.parse(m[1]));
    } catch {
      // broken JSON-LD is common; the meta tags still count
    }
  }
  return events;
}

function placeOf(location: unknown): string {
  const l = (Array.isArray(location) ? location[0] : location) as
    Json | string | undefined;
  if (!l) return '';
  if (typeof l === 'string') return clean(l);
  const address = l['address'] as Json | string | undefined;
  const addressText =
    typeof address === 'string'
      ? address
      : address
        ? [
            address['streetAddress'],
            address['postalCode'],
            address['addressLocality'],
          ]
            .filter((x) => typeof x === 'string')
            .join(' ')
        : '';
  return [clean(l['name']), clean(addressText)].filter(Boolean).join(', ');
}

/** The few lines of a page the AI needs, or null when there is nothing. */
export function summarizeHtml(html: string): string | null {
  const lines: string[] = [];
  const title =
    metaContent(html, ['og:title', 'twitter:title']) ||
    clean(/<title[^>]*>([\s\S]*?)<\/title>/iu.exec(html)?.[1]);
  if (title) lines.push(`Titel: ${title}`);
  const event = jsonLdEvents(html)[0];
  if (event) {
    const name = clean(event['name']);
    if (name && name !== title) lines.push(`Event: ${name}`);
    const start = clean(event['startDate']);
    const end = clean(event['endDate']);
    if (start) lines.push(`Beginn: ${start}`);
    if (end) lines.push(`Ende: ${end}`);
    const place = placeOf(event['location']);
    if (place) lines.push(`Ort: ${place}`);
  }
  const description =
    clean(event?.['description']) ||
    metaContent(html, ['og:description', 'description', 'twitter:description']);
  if (description) lines.push(`Beschreibung: ${description}`);
  if (!lines.length) return null;
  const text = lines.join('\n');
  return text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS - 1)}…` : text;
}

/**
 * What the links in `text` say, ready for the AI context; null when the
 * message has no link or no page could be read. Never throws: a page that
 * does not load only means the member is asked as usual.
 */
export async function readLinks(
  text: string,
  fetch: FetchLike,
  resolve: ResolveHost = resolveHost,
): Promise<string | null> {
  const urls = linksIn(text);
  if (!urls.length) return null;
  const parts = await Promise.all(
    urls.map(async (url) => {
      try {
        const html = await fetchHtml(url, fetch, resolve);
        const summary = html && summarizeHtml(html);
        return summary ? `${url}\n${summary}` : null;
      } catch {
        return null;
      }
    }),
  );
  const found = parts.filter((p): p is string => !!p);
  return found.length ? found.join('\n\n') : null;
}
