import { describe, expect, it } from 'vitest';
import {
  isPrivateAddress,
  linksIn,
  readLinks,
  summarizeHtml,
} from '../src/links.ts';

const EVENT_PAGE = `<!doctype html><html><head>
<title>Ignored &ndash; Site</title>
<meta property="og:title" content="Maker Faire Hannover 2027"/>
<meta property="og:description" content="Roboterk&auml;mpfe, Workshops &amp; Talks"/>
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[
  {"@type":"WebPage","name":"x"},
  {"@type":"Event","name":"Maker Faire Hannover","startDate":"2027-08-21T10:00",
   "endDate":"2027-08-22T17:00",
   "location":{"@type":"Place","name":"HCC","address":{"streetAddress":"Theodor-Heuss-Platz 1","postalCode":"30175","addressLocality":"Hannover"}}}
]}</script>
</head><body>${'x'.repeat(5000)}</body></html>`;

const publicDns = async () => ['93.184.216.34'];

function fakeFetch(
  pages: Record<string, { status?: number; body?: string; location?: string }>,
) {
  const calls: string[] = [];
  const f = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const p = pages[url];
    if (!p) return new Response('nope', { status: 404 });
    return new Response(p.body ?? '', {
      status: p.status ?? 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        ...(p.location ? { location: p.location } : {}),
      },
    });
  }) as typeof fetch;
  return { f, calls };
}

describe('links', () => {
  it('finds links without trailing punctuation', () => {
    expect(
      linksIn('Alle Infos hier: https://maker-faire.de/hannover/. Danke!'),
    ).toEqual(['https://maker-faire.de/hannover/']);
    expect(linksIn('kein Link')).toEqual([]);
  });

  it('keeps only title, event data and description', () => {
    expect(summarizeHtml(EVENT_PAGE)).toBe(
      [
        'Titel: Maker Faire Hannover 2027',
        'Event: Maker Faire Hannover',
        'Beginn: 2027-08-21T10:00',
        'Ende: 2027-08-22T17:00',
        'Ort: HCC, Theodor-Heuss-Platz 1 30175 Hannover',
        'Beschreibung: Roboterkämpfe, Workshops & Talks',
      ].join('\n'),
    );
    expect(summarizeHtml('<html><body>nur Text</body></html>')).toBeNull();
  });

  it('reads a public page for the AI', async () => {
    const { f } = fakeFetch({
      'https://maker-faire.de/hannover/': { body: EVENT_PAGE },
    });
    const info = await readLinks(
      'Alle Infos hier: https://maker-faire.de/hannover/',
      f,
      publicDns,
    );
    expect(info).toContain('Beginn: 2027-08-21T10:00');
    expect(info!.length).toBeLessThan(600);
  });

  it('never fetches private addresses, also not after a redirect', async () => {
    const { f, calls } = fakeFetch({
      'https://example.org/': {
        status: 302,
        location: 'http://127.0.0.1:8080/admin',
      },
    });
    expect(
      await readLinks(
        'http://localhost:3000/ und https://example.org/',
        f,
        publicDns,
      ),
    ).toBeNull();
    expect(calls).toEqual(['https://example.org/']);
    const internal = fakeFetch({});
    expect(
      await readLinks('https://intern.example/', internal.f, async () => [
        '10.0.0.5',
      ]),
    ).toBeNull();
    expect(internal.calls).toEqual([]);
  });

  it('tells private from public addresses', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.20.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '::1',
      'fd00::1',
      '::ffff:10.0.0.1',
    ])
      expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ['93.184.216.34', '2a01:4f8::1'])
      expect(isPrivateAddress(ip), ip).toBe(false);
  });

  it('a page that fails to load is no error', async () => {
    const f = (async () => {
      throw new Error('ECONNRESET');
    }) as unknown as typeof fetch;
    expect(await readLinks('https://example.org/', f, publicDns)).toBeNull();
  });
});
