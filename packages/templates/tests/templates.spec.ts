import { describe, expect, it } from 'vitest';
import { build } from './fixtures.ts';
import { DEFAULT_CONFIG, runChecks, type CheckResult } from '@postomat/core';
import {
  facebookText,
  instagramCaption,
  meetupCopyFields,
  renderCard,
  approvedSummary,
  wikiContent,
  wikiPageTitle,
  wordpressContent,
  type CardChannel,
  type CardInput,
  type TemplateContext,
} from '../src/index.ts';

const event: TemplateContext = {
  type: 'event',
  config: DEFAULT_CONFIG,
  defaultDurationMin: 180,
  facts: {
    title: 'Lötkurs für Anfänger',
    description:
      'An einem Abend lötest du dein eigenes blinkendes Abzeichen. Keine Vorkenntnisse nötig.',
    date: '2026-12-11',
    startTime: '18:00',
    places: 8,
    costs: '5 € Material',
    isWorkshop: true,
  },
};

const projekt: TemplateContext = {
  type: 'projekt',
  config: DEFAULT_CONFIG,
  defaultDurationMin: 180,
  facts: {
    title: 'Nixie-Uhr',
    description: 'Eine Uhr mit alten Röhren aus der DDR.',
    trickiest: 'Die Hochspannung',
  },
};

const links = {
  meetup: 'https://www.meetup.com/attraktor/events/312070001/',
  website: 'http://localhost:8081/loetkurs/',
  wiki: null,
  meetupId: '312070001',
};

describe('channel texts: AI body in the template frame', () => {
  it('event drafts (DE + EN) per channel', () => {
    const drafts = build(event, [
      'wordpress',
      'wiki',
      'meetup',
      'instagram',
      'facebook',
    ]);
    expect(drafts).toMatchSnapshot();
    for (const ch of [
      'wordpress',
      'meetup',
      'instagram',
      'facebook',
    ] as const) {
      expect(drafts[ch]!.textDe.length).toBeGreaterThan(10);
      expect(drafts[ch]!.textEn.length).toBeGreaterThan(10);
    }
  });

  it('event outputs', () => {
    const d = build(event, [
      'wordpress',
      'wiki',
      'meetup',
      'instagram',
      'facebook',
    ]);
    const caption = instagramCaption(d.instagram!);
    expect(caption).toContain('🕓 Freitag, den 11.12.26 | 18 – 21 Uhr');
    expect(caption).toContain('📍 Attraktor e.V., Eschelsweg 4, 22767 Hamburg');
    expect(caption).toContain('🇬🇧');
    expect(caption).toMatchSnapshot('instagram');
    expect(facebookText(d.facebook!, links)).toMatchSnapshot('facebook');
    expect(
      meetupCopyFields(event, d.meetup!, 'Bildung & Workshops'),
    ).toMatchSnapshot('meetup');
    expect(wordpressContent(event, d.wordpress!, links)).toMatchSnapshot(
      'wordpress',
    );
    expect(wikiPageTitle(event)).toBe('Termin:Lötkurs für Anfänger 2026-12-11');
    expect(wikiContent(event, d.wiki!, links)).toMatchSnapshot('wiki');
  });

  it('projekt drafts and outputs', () => {
    const d = build(projekt, ['instagram', 'facebook']);
    expect(Object.keys(d)).toEqual(['instagram', 'facebook']);
    expect(instagramCaption(d.instagram!)).toMatchSnapshot('instagram');
    expect(facebookText(d.facebook!, {})).toMatchSnapshot('facebook');
    expect(instagramCaption(d.instagram!)).toContain(
      'Das Kniffligste: Die Hochspannung.',
    );
  });

  it('uses AI bodies when present', () => {
    const d = build(
      {
        ...event,
        ai: {
          hookDe: 'Du wolltest schon immer mal löten? 🔥',
          bodyDe: 'KI.',
          bodyEn: 'AI.',
          shortEn: 'Short.',
          titleEn: 'Soldering for beginners',
        },
      },
      ['instagram', 'meetup'],
    );
    expect(
      d.instagram!.textDe.startsWith('Du wolltest schon immer mal löten? 🔥'),
    ).toBe(true);
    expect(d.meetup!.fields['title']).toBe(
      'Lötkurs für Anfänger / Soldering for beginners',
    );
  });

  it('keeps Instagram within 8 hashtags', () => {
    const many = {
      ...DEFAULT_CONFIG,
      hashtags: {
        ...DEFAULT_CONFIG.hashtags,
        base: Array.from({ length: 12 }, (_, i) => `#t${i}`),
      },
    };
    const d = build({ ...event, config: many }, ['instagram']);
    expect(d.instagram!.fields['hashtags'].split(' ')).toHaveLength(8);
  });
});

describe('Matrix messages', () => {
  it('renders the card', () => {
    const checks = runChecks({
      post: {
        id: 1,
        type: 'event',
        status: 'zur_freigabe',
        version: 1,
        facts: event.facts,
        authorMatrixId: '@lena:localhost',
        authorUsername: 'lena',
      },
      channels: [],
      photos: [{ id: 1, consent: 'frei', kind: 'photo' }],
      now: new Date('2026-11-23T13:00:00Z'),
    });
    const card = renderCard({
      title: 'Lötkurs für Anfänger',
      authorUsername: 'lena',
      version: 1,
      status: 'zur_freigabe',
      type: 'event',
      facts: event.facts,
      instagramExcerpt: 'Lust auf „Lötkurs für Anfänger“? 🔥',
      channels: [
        { channel: 'wordpress', mode: 'auto', status: 'entwurf' },
        { channel: 'wiki', mode: 'auto', status: 'entwurf' },
        { channel: 'meetup', mode: 'copy', status: 'entwurf' },
        { channel: 'instagram', mode: 'copy', status: 'entwurf' },
        { channel: 'facebook', mode: 'copy', status: 'entwurf' },
      ],
      note: 'Lötstationen sind da, niemand muss etwas mitbringen.',
      checks,
      editUrl: 'http://localhost:3000/redaktion/1',
    });
    expect(card.body).toMatchSnapshot();
    expect(card.html).toMatchSnapshot();
    expect(card.html).toContain(
      '➡️ <a href="http://localhost:3000/redaktion/1">Im Browser bearbeiten</a>',
    );
  });

  it('only claims channels online that really are', () => {
    const msg = approvedSummary({
      approver: 'mira',
      copyHelperUrl: 'http://x/k',
      channels: [
        { channel: 'wordpress', mode: 'auto', status: 'fehler' },
        { channel: 'wiki', mode: 'auto', status: 'veroeffentlicht' },
        { channel: 'meetup', mode: 'copy', status: 'kopieren' },
      ],
    });
    expect(msg.body).toBe(
      'Freigegeben von @mira. Wiki ist online. ⚠️ Website: Fehler\n@mira: Meetup braucht dich kurz 👉 Kopierhilfe öffnen http://x/k',
    );
  });
});

describe('#medienteam card layout', () => {
  const okChecks: CheckResult[] = [
    { id: 'a', level: 'block', ok: true, label: 'Datum in der Zukunft' },
    { id: 'b', level: 'warn', ok: true, label: 'EN-Text vorhanden' },
    { id: 'c', level: 'warn', ok: true, label: 'Foto frei verwendbar' },
  ];
  const beforeApproval: CardChannel[] = [
    { channel: 'wordpress', mode: 'auto', status: 'entwurf' },
    { channel: 'wiki', mode: 'auto', status: 'entwurf' },
    { channel: 'meetup', mode: 'copy', status: 'entwurf' },
    { channel: 'instagram', mode: 'copy', status: 'entwurf' },
    { channel: 'facebook', mode: 'copy', status: 'entwurf' },
  ];
  const base: CardInput = {
    title: 'Lötkurs',
    authorUsername: 'lena',
    version: 2,
    status: 'zur_freigabe',
    type: 'event',
    facts: { date: '2026-12-11', startTime: '18:00' },
    channels: beforeApproval,
    checks: okChecks,
    editUrl: 'http://x/r/1',
  };
  const card = (over: Partial<CardInput> = {}) =>
    renderCard({ ...base, ...over });
  // Matrix org.matrix.custom.html allow-list (subset we may use).
  const allowed = new Set([
    'h4',
    'p',
    'b',
    'i',
    'ul',
    'li',
    'blockquote',
    'a',
    'br',
  ]);
  const tagsOf = (html: string) =>
    [...html.matchAll(/<\/?([a-z0-9]+)/g)].map((m) => m[1]);

  it.each([
    ['zur_freigabe', '🟡 Zur Freigabe · v2 · von @lena'],
    ['aenderung_gewuenscht', '🟠 Änderung gewünscht · v2 · von @lena'],
    ['geplant', '🔵 Freigegeben · @mira · v2 · von @lena'],
    ['online', '🟢 Online · v2 · von @lena'],
    ['verworfen', '🔴 Verworfen · v2 · von @lena'],
  ] as const)('status line for %s', (status, line) => {
    const c = card({ status, approvedBy: 'mira' });
    expect(c.body.split('\n')[1]).toBe(line);
    const [emoji, ...rest] = line.split(' ');
    expect(c.html).toContain(`<p>${emoji} <b>`);
    expect(c.html).toContain(rest.join(' ').split(' · v2')[0]);
    expect(tagsOf(c.html).every((t) => allowed.has(t))).toBe(true);
    expect(c.html).not.toContain('<table');
  });

  it('shows the action footer for the state', () => {
    // who is affected: the public (auto channels) and @author (by DM)
    expect(card().body).toContain(
      '👍 = freigeben (Website und Wiki gehen sofort online) · ✏️ oder Antwort im Thread = zurück in Bearbeitung – die Antwort geht per DM an @lena\n➡️ Im Browser bearbeiten: http://x/r/1',
    );
    expect(
      card({
        channels: [{ channel: 'instagram', mode: 'copy', status: 'entwurf' }],
      }).body,
    ).toContain('👍 = freigeben · ✏️');
    expect(card({ status: 'aenderung_gewuenscht' }).body).toContain(
      'Jemand aus dem Medienteam ändert den Beitrag im Browser und klickt „Erneut zur Freigabe“. @lena ist informiert. Antworten im Thread bleiben intern.',
    );
    for (const status of ['geplant', 'online', 'verworfen'] as const) {
      const c = card({ status });
      expect(c.body).not.toContain('👍');
      expect(c.html).toContain(
        '<p>➡️ <a href="http://x/r/1">Im Browser ansehen</a></p>',
      );
    }
  });

  it('groups the channels before approval', () => {
    const c = card();
    expect(c.body).toContain(
      [
        'Kanäle:',
        '• Website + Wiki: Postomat veröffentlicht bei Freigabe',
        '• Meetup: selbst anlegen (Kopierhilfe)',
        '• Instagram + Facebook: selbst posten (Kopiervorlage)',
      ].join('\n'),
    );
    expect(c.html).toContain(
      '<p><b>Kanäle</b></p><ul><li>Website + Wiki: Postomat veröffentlicht bei Freigabe</li><li>Meetup: selbst anlegen (Kopierhilfe)</li><li>Instagram + Facebook: selbst posten (Kopiervorlage)</li></ul>',
    );
  });

  it('lists channel results with links and errors after approval', () => {
    const c = card({
      status: 'geplant',
      approvedBy: 'mira',
      channels: [
        {
          channel: 'wordpress',
          mode: 'auto',
          status: 'veroeffentlicht',
          url: 'https://w/1',
        },
        { channel: 'wiki', mode: 'auto', status: 'fehler', error: 'HTTP 500' },
        {
          channel: 'meetup',
          mode: 'copy',
          status: 'erledigt',
          url: 'https://m/1',
        },
        { channel: 'instagram', mode: 'copy', status: 'kopieren' },
        { channel: 'facebook', mode: 'off', status: 'aus' },
      ],
    });
    expect(c.body).toContain(
      [
        'Kanäle:',
        '• Website: Online – https://w/1',
        '• ⚠️ Wiki: Fehler',
        '• Meetup: Gefunden – https://m/1',
        '• Instagram: Kopieren',
      ].join('\n'),
    );
    expect(c.html).toContain(
      '<li>Website: Online – <a href="https://w/1">https://w/1</a></li><li>⚠️ Wiki: Fehler</li>',
    );
    expect(c.body).not.toContain('Facebook');
    expect(c.body).not.toContain('bei Freigabe');
  });

  it('collapses passing checks into one line', () => {
    const c = card();
    expect(c.body).toContain('✅ Alle 3 Prüfungen ok');
    expect(c.html).toContain('<p>✅ Alle 3 Prüfungen ok</p>');
    expect(c.body).not.toContain('EN-Text vorhanden');
  });

  it('lists only failing checks with a count', () => {
    const c = card({
      checks: [
        okChecks[0],
        { ...okChecks[1], ok: false },
        { ...okChecks[2], ok: false },
      ],
    });
    expect(c.body).toContain(
      'Prüfungen (1 von 3 ok)\n• ⚠️ EN-Text vorhanden\n• ⚠️ Foto frei verwendbar',
    );
    expect(c.body).not.toContain('Datum in der Zukunft');
    expect(c.html).toContain(
      '<p><b>Prüfungen (1 von 3 ok)</b></p><ul><li>⚠️ EN-Text vorhanden</li><li>⚠️ Foto frei verwendbar</li></ul>',
    );
  });

  it('shows note and IG excerpt as quotes, and leaves them out when absent', () => {
    const withAll = card({ note: 'Bitte Fotos', instagramExcerpt: 'Lust?' });
    expect(withAll.body).toContain('IG: „Lust?“');
    expect(withAll.body).toContain('💬 Notiz von @lena: „Bitte Fotos“');
    expect(withAll.html).toContain(
      '<blockquote><i>IG:</i> „Lust?“</blockquote>',
    );
    expect(withAll.html).toContain(
      '<blockquote>💬 <b>Notiz von @lena:</b> „Bitte Fotos“</blockquote>',
    );
    const bare = card();
    expect(bare.body).not.toContain('IG:');
    expect(bare.body).not.toContain('💬');
    expect(bare.html).not.toContain('<blockquote>');
  });

  it('formats the approval summary as paragraphs and a list', () => {
    const msg = approvedSummary({
      approver: 'mira',
      copyHelperUrl: 'http://x/k',
      channels: [
        {
          channel: 'wordpress',
          mode: 'auto',
          status: 'veroeffentlicht',
          url: 'https://w/1',
        },
        { channel: 'wiki', mode: 'auto', status: 'fehler' },
        { channel: 'meetup', mode: 'copy', status: 'kopieren' },
      ],
    });
    expect(msg.html).toBe(
      '<p>🔵 <b>Freigegeben</b> von @mira.</p>' +
        '<ul><li>🟢 Website: online – <a href="https://w/1">https://w/1</a></li><li>⚠️ Wiki: Fehler</li></ul>' +
        '<p>@mira: Meetup braucht dich kurz 👉 <a href="http://x/k">Kopierhilfe öffnen</a></p>',
    );
  });
});

describe('dmSummary', () => {
  it('shows a Projekt description only once', async () => {
    const { dmSummary } = await import('../src/messages.ts');
    const msg = dmSummary({
      type: 'projekt',
      facts: { title: 'Nixie-Uhr', description: 'Eine Uhr mit Röhren.' },
      channels: [{ channel: 'instagram', mode: 'copy' }],
      url: 'http://postomat.test/b/1',
      excerpt: 'Eine Uhr mit Röhren.',
    });
    expect(msg.body.split('Eine Uhr mit Röhren.').length - 1).toBe(1);
    expect(msg.body).toContain('Nixie-Uhr\nProjekt\n');
  });
});

describe('who is told what (change request, discard)', () => {
  it('DMs the author about a change request without asking for a reply', async () => {
    const { DM } = await import('../src/messages.ts');
    expect(DM.changeRequested('Lötkurs', 'kai', 'Uhrzeit prüfen')).toBe(
      '✏️ @kai aus dem Medienteam möchte an „Lötkurs“ noch etwas ändern: „Uhrzeit prüfen“\nDu musst nichts tun – das Medienteam passt den Beitrag an und gibt ihn dann frei. Ich melde mich, wenn er online ist.',
    );
    expect(DM.changeRequested('Lötkurs', 'kai')).toContain('ändern.\n');
    expect(DM.changeRequested('Lötkurs', 'kai')).not.toMatch(/antworte/i);
    // Untitled draft: no quoted placeholder title.
    expect(DM.changeRequested(undefined, 'kai')).toContain(
      'möchte an deinem Beitrag noch etwas ändern.',
    );
    expect(DM.discarded(undefined, 'kai')).toContain(
      'hat deinen Beitrag nicht veröffentlicht.',
    );
    expect(DM.rueckfrageAck(true)).toContain('(im Thread der Karte)');
    expect(DM.rueckfrageAck(false)).not.toContain('Thread');
  });

  it('DMs the author about a discard and names whom to ask', async () => {
    const { DM } = await import('../src/messages.ts');
    expect(DM.discarded('Lötkurs', 'kai')).toBe(
      'Das Medienteam (@kai) hat „Lötkurs“ nicht veröffentlicht. Bei Fragen schreib @kai in Matrix an.',
    );
  });

  it('thread note says the author was told, and repeats a comment only when given', async () => {
    const { THREAD } = await import('../src/messages.ts');
    expect(THREAD.changeRequested('kai', 'lena', 'Uhrzeit prüfen')).toBe(
      '✏️ Änderung gewünscht von @kai: „Uhrzeit prüfen“. @lena ist per DM informiert. Im Browser ändern und „Erneut zur Freigabe“ klicken.',
    );
    expect(THREAD.changeRequested('kai', 'lena')).toBe(
      '✏️ Änderung gewünscht von @kai. @lena ist per DM informiert. Im Browser ändern und „Erneut zur Freigabe“ klicken.',
    );
    // the author asked themselves: nobody was DMed
    expect(THREAD.changeRequested('lena', 'lena')).not.toContain('per DM');
  });

  it('tells the member a question answer goes to the Medienteam', async () => {
    const { dmRueckfrage } = await import('../src/messages.ts');
    expect(dmRueckfrage('Lötkurs', 'Bis wann?', 'kai')).toMatch(
      /Antworte einfach hier – deine Antwort geht ans Medienteam\.$/,
    );
  });

  it('escapes the author name in the card footer HTML', () => {
    const c = renderCard({
      title: 'x',
      authorUsername: '<b>evil</b>',
      version: 1,
      status: 'zur_freigabe',
      type: 'event',
      facts: { title: 'x' },
      channels: [],
      checks: [],
      editUrl: 'http://x/r/1',
    });
    expect(c.html).not.toContain('<b>evil</b>');
    expect(c.html).toContain('&lt;b&gt;evil&lt;/b&gt;');
  });
});
