import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  channelPosts,
  conversations,
  eq,
  history,
  photos,
  posts,
} from '@postomat/db';
import {
  approvePost,
  askMember,
  discardPost,
  editChannelText,
  editFacts,
  requestChange,
  resolveSuggestedFacts,
  resubmit,
  retryTexts,
  setBannerColor,
  setChannelLink,
  setPhotoConsent,
  retryChannel,
  saveRoomSettings,
  submitPost,
} from '@postomat/workflow';
import { PHOTO_QUESTION_PROJEKT } from '@postomat/core';
import { Harness, ROOMS, testPhoto } from '../src/harness.ts';

const LENA = '@lena:localhost';
const KAI = '@kai:localhost';
const MIRA = '@mira:localhost';
const GAST = '@gast:localhost';

/** Runs the event dialog up to the review step. */
async function collectEvent(
  h: Harness,
  opts: { consent?: string; title?: string } = {},
) {
  await h.dm(
    LENA,
    `Ich will am 11.12. einen ${opts.title ?? 'Lötkurs für Anfänger'} machen`,
  );
  await h.dm(LENA, '1');
  await h.dm(LENA, 'Wir löten Abzeichen.');
  await h.dm(LENA, '18 Uhr, 8 Plätze, kostenlos');
  if (opts.consent) {
    await h.photo(LENA, await testPhoto());
    await h.dm(LENA, opts.consent);
  } else {
    await h.dm(LENA, 'nein');
  }
}

async function cardOf(h: Harness): Promise<string> {
  const [p] = await h.db.db.select().from(posts);
  return p.cardEventId!;
}

describe('scenarios', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await new Harness().start();
  }, 30000);
  // Tests that provoke failures on purpose list them in h.allowedErrors.
  afterEach(async () => {
    try {
      h.assertNoErrors(h.allowedErrors);
    } finally {
      await h.stop();
    }
  });

  it('supports hilfe, status, neu and abbrechen', async () => {
    expect((await h.dm(LENA, 'hilfe'))[0]).toContain(
      '• „neu“ – neuen Beitrag starten',
    );
    expect(await h.dm(LENA, 'status')).toEqual([
      'Du hast noch keine Beiträge. Erzähl einfach, was du vorhast!',
    ]);
    await h.dm(LENA, 'Ich will am 11.12. einen Lötkurs machen');
    expect((await h.dm(LENA, 'neu'))[0]).toContain(
      'Du hast schon einen Entwurf „Lötkurs“',
    );
    // another command answers "Verwerfen?" with no: the draft is kept
    const status = await h.dm(LENA, 'status');
    expect(status[0]).toBe('Okay, dann machen wir weiter.');
    expect(status[1]).toBe(
      'Deine Beiträge:\n• Lötkurs: Entwurf – http://postomat.test/b/1',
    );
    expect(await h.dm(LENA, 'abschicken')).toEqual([
      'Mir fehlt noch etwas, bevor ich es abschicken kann.\nWas möchtest du einreichen?\n1️⃣ Event (ein Termin im Attraktor)\n2️⃣ Projekt (etwas, das du gebaut hast)',
    ]);
    expect(await h.dm(LENA, 'abbrechen')).toEqual([
      'Deinen Entwurf „Lötkurs“ verwerfen? (ja/nein)',
    ]);
    expect(await h.dm(LENA, 'ja')).toEqual([
      'Okay, den Entwurf habe ich verworfen. Schreib einfach, wenn du etwas Neues hast.',
    ]);
    const [p] = await h.db.db.select().from(posts);
    expect(p.status).toBe('verworfen');
    expect(await h.dm(LENA, 'neu')).toEqual([
      'Hi Lena! Erzähl einfach, was du vorhast oder gemacht hast. Ein Satz reicht.',
    ]);
  });

  it('reads a follow-up sent while the AI still reads the first part together with it', async () => {
    await h.dm(LENA, 'Ich habe eine Nixie-Uhr gebaut');
    await h.dm(LENA, 'Eine Uhr mit alten Röhren.');
    // Hold the AI on the first part until the second one has arrived.
    const ai = h.deps.ai;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let started!: () => void;
    const inFlight = new Promise<void>((r) => (started = r));
    const first =
      'Es mit einer kleinen lokalen ki zum laufen zu kriegen ohne vor';
    h.deps.ai = {
      interpret: async (input) => {
        if (input.text === first) {
          started();
          await gate;
        }
        return ai.interpret(input);
      },
      interpretCandidateReply: (input) => ai.interpretCandidateReply(input),
      writeTexts: (input) => ai.writeTexts(input),
      probe: () => ai.probe(),
      status: () => ai.status(),
    };
    const before = h.matrix.sent.length;
    const a = h.dm(LENA, first);
    await inFlight;
    const b = h.dm(LENA, 'Cloud');
    release();
    await Promise.all([a, b]);
    const replies = h.matrix.sent
      .slice(before)
      .filter((m) => m.roomId === ROOMS.dmLena)
      .map((m) => m.body);
    // One answer to both parts, no "Das hab ich nicht ganz verstanden" for "Cloud".
    expect(replies).toEqual([PHOTO_QUESTION_PROJEKT]);
    const [p] = await h.db.db.select().from(posts);
    expect(p.facts.trickiest).toBe(
      'Es mit einer kleinen lokalen ki zum laufen zu kriegen ohne vor Cloud',
    );
  });

  it('runs the Projekt flow, requires a photo and rejects unsupported images', async () => {
    expect((await h.dm(LENA, 'Ich habe eine Nixie-Uhr gebaut'))[0]).toBe(
      'Cool, ein Projekt! Ich habe verstanden:\n• Nixie-Uhr\n\nWas hast du gebaut? Ein, zwei Sätze reichen.',
    );
    await h.dm(LENA, 'Eine Uhr mit alten Röhren.');
    expect(await h.dm(LENA, 'Die Hochspannung.')).toEqual([
      'Schick mir bitte ein Foto davon. Für Projekte brauche ich mindestens eins.',
    ]);
    expect((await h.dm(LENA, 'nein'))[0]).toContain(
      'Ohne Foto kann ich ein Projekt leider nicht einreichen.',
    );
    expect(await h.photo(LENA, Buffer.from('GIF89a........'))).toEqual([
      'Das Format kenne ich leider nicht. Schick das Foto bitte als JPEG, PNG oder WebP.',
    ]);
    // a PDF arrives as m.file and gets the same answer instead of silence
    const before = h.matrix.sent.length;
    await h.bot.handle({
      kind: 'message',
      roomId: ROOMS.dmLena,
      eventId: '$pdf',
      sender: LENA,
      msgtype: 'm.file',
      body: 'flyer.pdf',
      content: {
        msgtype: 'm.file',
        body: 'flyer.pdf',
        info: { mimetype: 'application/pdf' },
      },
    });
    expect(h.matrix.sent.slice(before).map((m) => m.body)).toEqual([
      'Das Format kenne ich leider nicht. Schick das Foto bitte als JPEG, PNG oder WebP.',
    ]);
    await h.photo(LENA, await testPhoto());
    const summary = await h.dm(LENA, '2');
    expect(summary[0]).toContain('aber nicht gefragt');
    expect(summary[1]).toContain('Instagram · Facebook · DE + EN');
    const [photo] = await h.db.db
      .select()
      .from(photos)
      .where(eq(photos.kind, 'photo'));
    expect(photo.consent).toBe('einwilligung_fehlt');
    const channels = await h.db.db.select().from(channelPosts);
    expect(
      channels
        .filter((c) => c.mode !== 'off')
        .map((c) => c.channel)
        .sort(),
    ).toEqual(['facebook', 'instagram']);
  });

  it('blocks approval with the reason in the thread', async () => {
    await collectEvent(h, { consent: '2' });
    await h.dm(LENA, 'abschicken');
    const card = await cardOf(h);
    await h.react(MIRA, card, '👍');
    expect(h.matrix.messages(ROOMS.medienteam, card).at(-1)?.body).toBe(
      'Freigabe nicht möglich: Foto: Einwilligung fehlt',
    );
    const [p] = await h.db.db.select().from(posts);
    expect(p.status).toBe('zur_freigabe');
  });

  it('validates Redaktion inputs and locks the banner after approval', async () => {
    await collectEvent(h, { consent: '1' });
    await h.dm(LENA, 'abschicken');
    const [photo] = await h.db.db.select().from(photos);
    await expect(
      setPhotoConsent(h.deps, 1, photo.id, 'hacked' as never, 'mira'),
    ).rejects.toThrow('Unbekannte Einwilligung');
    await expect(
      setBannerColor(h.deps, 1, 'lila' as never, 'mira'),
    ).rejects.toThrow('Unbekannte Banner-Farbe');
    await expect(
      editFacts(h.deps, 1, { endTime: '99:99' }, 'mira'),
    ).rejects.toThrow('Endzeit bitte als HH:MM');
    await h.react(MIRA, await cardOf(h), '👍');
    await expect(setBannerColor(h.deps, 1, 'rot', 'mira')).rejects.toThrow(
      'kann nicht mehr bearbeitet werden',
    );
    const [p] = await h.db.db.select().from(posts);
    expect(p.bannerColor).toBe('mint');
  });

  it('accepts only Meetup event links for the Meetup channel', async () => {
    await collectEvent(h);
    await h.dm(LENA, 'abschicken');
    await h.react(MIRA, await cardOf(h), '👍');
    await expect(
      setChannelLink(h.deps, 1, 'meetup', 'https://example.com/x', 'mira'),
    ).rejects.toThrow('Link zum Meetup-Event');
    await setChannelLink(
      h.deps,
      1,
      'meetup',
      'https://www.meetup.com/attraktor/events/999/',
      'mira',
    );
    const rows = await h.db.db
      .select()
      .from(channelPosts)
      .where(eq(channelPosts.channel, 'meetup'));
    expect(rows[0]).toMatchObject({ status: 'erledigt', remoteId: '999' });
  });

  it('changes membership through the room picker without a restart (≤ 5 min cache)', async () => {
    expect((await h.dm(GAST, 'Hallo', ROOMS.dmGast))[0]).toContain(
      'nur für Attraktor-Mitglieder',
    );
    h.matrix.addRoom('!gaeste:localhost', ['@postomat:localhost', GAST], {
      alias: '#gaeste:localhost',
    });
    await saveRoomSettings(
      h.deps,
      {
        memberRooms: ['#mitglieder:localhost', '#gaeste:localhost'],
        medienteamRoom: '#medienteam:localhost',
      },
      'admin',
    );
    expect((await h.dm(GAST, 'Hallo', ROOMS.dmGast))[0]).toContain(
      'nur für Attraktor-Mitglieder',
    ); // still cached
    h.clock = new Date(h.clock.getTime() + 301_000);
    expect((await h.dm(GAST, 'Hallo', ROOMS.dmGast))[0]).toBe(
      'Hi Gast! Erzähl einfach, was du vorhast oder gemacht hast. Ein Satz reicht.',
    );
  });

  it('marks failed channels as fehler and retries idempotently', async () => {
    h.wordpress.failNextCreates = 10;
    await collectEvent(h);
    await h.dm(LENA, 'abschicken');
    await h.react(MIRA, await cardOf(h), '👍');
    const [wp] = await h.db.db
      .select()
      .from(channelPosts)
      .where(eq(channelPosts.channel, 'wordpress'));
    expect(wp.status).toBe('fehler');
    expect(wp.error).toBe(
      'Website nicht erreichbar – später „Erneut versuchen“.',
    );
    const summary = h.matrix
      .messages(ROOMS.medienteam)
      .filter((m) => !m.opts.threadRoot && !m.opts.replaces)
      .at(-1)!.body;
    expect(summary).toContain('Wiki ist online.');
    expect(summary).toContain('⚠️ Website: Fehler');
    h.wordpress.failNextCreates = 0;
    await retryChannel(h.deps, 1, 'wordpress', 'mira');
    await h.queue.drain();
    await retryChannel(h.deps, 1, 'wordpress', 'mira').catch(() => undefined); // not in fehler anymore
    await h.queue.drain();
    expect(h.wordpress.posts).toHaveLength(1);
    expect(h.wordpress.media).toHaveLength(1); // banner uploaded once across retries
    const [after] = await h.db.db
      .select()
      .from(channelPosts)
      .where(eq(channelPosts.channel, 'wordpress'));
    expect(after.status).toBe('veroeffentlicht');
    // the member hears about the late website link, the wiki page gets it too
    expect(h.matrix.messages(ROOMS.dmLena).at(-1)?.body).toContain(after.url!);
    expect(
      h.wiki.pages.get('Termin:Lötkurs für Anfänger 2026-12-11'),
    ).toContain(`|url=${after.url}`);
  });

  it('never overwrites an existing wiki page', async () => {
    h.wiki.pages.set('Termin:Lötkurs für Anfänger 2026-12-11', 'fremde Seite');
    await collectEvent(h);
    await h.dm(LENA, 'abschicken');
    await h.react(MIRA, await cardOf(h), '👍');
    const [wiki] = await h.db.db
      .select()
      .from(channelPosts)
      .where(eq(channelPosts.channel, 'wiki'));
    expect(wiki.status).toBe('fehler');
    expect(wiki.error).toContain('gibt es schon');
    expect(h.wiki.pages.get('Termin:Lötkurs für Anfänger 2026-12-11')).toBe(
      'fremde Seite',
    );
  });

  it('never takes over the WordPress post of an earlier post with the same title and date', async () => {
    h.wordpress.posts.push({
      id: 500,
      title: 'Lötkurs für Anfänger',
      content: '<p>fremder Beitrag</p>',
      status: 'publish',
      slug: 'loetkurs-fuer-anfaenger-2026-12-11',
      categories: [],
      featured_media: 0,
      link: `${h.wordpress.url}/loetkurs-fuer-anfaenger-2026-12-11/`,
    });
    await collectEvent(h);
    await h.dm(LENA, 'abschicken');
    await h.react(MIRA, await cardOf(h), '👍');
    const [wp] = await h.db.db
      .select()
      .from(channelPosts)
      .where(eq(channelPosts.channel, 'wordpress'));
    expect(wp.status).toBe('veroeffentlicht');
    expect(wp.remoteId).not.toBe('500');
    expect(wp.url).toContain('loetkurs-fuer-anfaenger-2026-12-11-2');
    expect(h.wordpress.posts.find((p) => p.id === 500)?.content).toBe(
      '<p>fremder Beitrag</p>',
    );
  });

  it('asks in the thread when the Meetup feed is ambiguous; a number links (no change request)', async () => {
    await collectEvent(h);
    await h.dm(LENA, 'abschicken');
    const card = await cardOf(h);
    await h.react(KAI, card, '👍');
    h.meetup.events.push(
      { id: '1001', title: 'Lötkurs', start: '2026-12-11T18:00' },
      { id: '1002', title: 'Basteldonnerstag', start: '2026-12-11T19:00' },
    );
    await h.runMeetupPoll();
    await h.runMeetupPoll(); // asks only once
    const questions = h.matrix
      .messages(ROOMS.medienteam, card)
      .filter((m) => m.body.startsWith('Ist eins davon'));
    expect(questions).toHaveLength(1);
    expect(questions[0].body).toContain('1️⃣ Lötkurs (Fr 11.12. 18:00)');
    await h.threadReply(MIRA, card, '1');
    const [meetup] = await h.db.db
      .select()
      .from(channelPosts)
      .where(eq(channelPosts.channel, 'meetup'));
    expect(meetup.status).toBe('erledigt');
    expect(meetup.url).toBe('https://www.meetup.com/attraktor/events/1001/');
    const [p] = await h.db.db.select().from(posts);
    expect(p.status).toBe('geplant');
  });

  it('submits from the web with a note and relays a Rückfrage', async () => {
    await collectEvent(h);
    await submitPost(
      h.deps,
      1,
      'lena',
      'Lötstationen sind da, niemand muss etwas mitbringen.',
    );
    await h.queue.drain();
    const card = await cardOf(h);
    expect(h.card(card)).toContain(
      'Notiz von @lena: „Lötstationen sind da, niemand muss etwas mitbringen.“',
    );
    await askMember(h.deps, 1, 'Gibt es eine Altersgrenze?', 'mira');
    await h.queue.drain();
    expect(h.matrix.messages(ROOMS.dmLena).at(-1)?.body).toContain(
      'Gibt es eine Altersgrenze?',
    );
    expect(await h.dm(LENA, 'Ab 12 Jahren')).toEqual([
      'Danke, deine Antwort steht jetzt beim Medienteam (im Thread der Karte).',
    ]);
    const log = await h.db.db
      .select()
      .from(history)
      .where(eq(history.postId, 1));
    expect(log.map((e) => e.message)).toContain('Antwort: „Ab 12 Jahren“');
    expect(h.matrix.messages(ROOMS.medienteam, card).at(-1)?.body).toBe(
      'Antwort von @lena: „Ab 12 Jahren“',
    );
    // the AI read a fact from the answer: offered, not applied
    const [p] = await h.db.db.select().from(posts);
    expect(p.suggestedFacts).toEqual({ audience: 'ab 12 Jahren' });
    expect(p.facts.audience).toBeUndefined();
    await resolveSuggestedFacts(h.deps, 1, true, 'mira');
    const [applied] = await h.db.db.select().from(posts);
    expect(applied.facts.audience).toBe('ab 12 Jahren');
    expect(applied.suggestedFacts).toBeNull();
  });

  describe('who is told about a change request or a discard', () => {
    const NOTE =
      '✏️ Änderung gewünscht von @kai: „Uhrzeit stimmt nicht“. @lena ist per DM informiert. Im Browser ändern und „Erneut zur Freigabe“ klicken.';
    const DM_TEXT =
      '✏️ @kai aus dem Medienteam möchte an „Lötkurs für Anfänger“ noch etwas ändern: „Uhrzeit stimmt nicht“\nDu musst nichts tun – das Medienteam passt den Beitrag an und gibt ihn dann frei. Ich melde mich, wenn er online ist.';
    const threadTexts = (card: string) =>
      h.matrix
        .messages(ROOMS.medienteam, card)
        .filter((m) => m.kind !== 'image')
        .map((m) => m.body);

    it('web: one thread note with the comment and one DM to the author', async () => {
      await collectEvent(h);
      await h.dm(LENA, 'abschicken');
      const card = await cardOf(h);
      const dmsBefore = h.matrix.messages(ROOMS.dmLena).length;
      expect(
        await requestChange(h.deps, 1, 'kai', ' Uhrzeit stimmt nicht ', {
          via: 'web',
        }),
      ).toBe(true);
      await h.queue.drain();
      expect(threadTexts(card).filter((t) => t.startsWith('✏️'))).toEqual([
        NOTE,
      ]);
      expect(
        h.matrix
          .messages(ROOMS.dmLena)
          .slice(dmsBefore)
          .map((m) => m.body),
      ).toEqual([DM_TEXT]);
      // further comments while 🟠: history only, nobody is told again
      expect(
        await requestChange(h.deps, 1, 'mira', 'Und das Datum?', {
          via: 'web',
        }),
      ).toBe(false);
      await h.queue.drain();
      expect(threadTexts(card).filter((t) => t.startsWith('✏️'))).toHaveLength(
        1,
      );
      expect(h.matrix.messages(ROOMS.dmLena).slice(dmsBefore)).toHaveLength(1);
    });

    it('✏️ reaction: one thread note and one DM, no double post', async () => {
      await collectEvent(h);
      await h.dm(LENA, 'abschicken');
      const card = await cardOf(h);
      const dmsBefore = h.matrix.messages(ROOMS.dmLena).length;
      await h.react(KAI, card, '✏️');
      await h.react(KAI, card, '✏️');
      expect(threadTexts(card).filter((t) => t.startsWith('✏️'))).toEqual([
        '✏️ Änderung gewünscht von @kai. @lena ist per DM informiert. Im Browser ändern und „Erneut zur Freigabe“ klicken.',
      ]);
      expect(
        h.matrix
          .messages(ROOMS.dmLena)
          .slice(dmsBefore)
          .map((m) => m.body),
      ).toEqual([
        '✏️ @kai aus dem Medienteam möchte an „Lötkurs für Anfänger“ noch etwas ändern.\nDu musst nichts tun – das Medienteam passt den Beitrag an und gibt ihn dann frei. Ich melde mich, wenn er online ist.',
      ]);
    });

    it('no DM when the author requests the change themselves', async () => {
      await collectEvent(h);
      await h.dm(LENA, 'abschicken');
      const card = await cardOf(h);
      const dmsBefore = h.matrix.messages(ROOMS.dmLena).length;
      await requestChange(h.deps, 1, 'lena', 'Doch 19 Uhr', { via: 'web' });
      await h.queue.drain();
      expect(h.matrix.messages(ROOMS.dmLena).slice(dmsBefore)).toHaveLength(0);
      expect(threadTexts(card).at(-1)).toBe(
        '✏️ Änderung gewünscht von @lena: „Doch 19 Uhr“. Im Browser ändern und „Erneut zur Freigabe“ klicken.',
      );
    });

    it('discard by the Medienteam DMs the author and closes the open question', async () => {
      await collectEvent(h);
      await h.dm(LENA, 'abschicken');
      await askMember(h.deps, 1, 'Bis wann geht der Kurs?', 'kai');
      await h.queue.drain();
      const dmsBefore = h.matrix.messages(ROOMS.dmLena).length;
      await discardPost(h.deps, 1, 'kai');
      await h.queue.drain();
      expect(
        h.matrix
          .messages(ROOMS.dmLena)
          .slice(dmsBefore)
          .map((m) => m.body),
      ).toEqual([
        'Das Medienteam (@kai) hat „Lötkurs für Anfänger“ nicht veröffentlicht. Bei Fragen schreib @kai in Matrix an.',
      ]);
      const [conv] = await h.db.db
        .select()
        .from(conversations)
        .where(eq(conversations.matrixUserId, LENA));
      expect(conv.questionPostId).toBeNull();
      const [p] = await h.db.db.select().from(posts);
      expect(p.status).toBe('verworfen');
      expect(p.pendingQuestion).toBeNull();
    });

    it('discarding a draft clears the chat that points at it', async () => {
      await h.dm(LENA, 'Ich will am 11.12. einen Lötkurs machen');
      const [before] = await h.db.db
        .select()
        .from(conversations)
        .where(eq(conversations.matrixUserId, LENA));
      expect(before.postId).toBe(1);
      await discardPost(h.deps, 1, 'kai');
      await h.queue.drain();
      const [after] = await h.db.db
        .select()
        .from(conversations)
        .where(eq(conversations.matrixUserId, LENA));
      expect(after.postId).toBeNull();
      expect(after.state).toBeNull();
    });
  });

  it('✏️ requests a change and resubmit posts the v2 banner in the thread', async () => {
    await collectEvent(h);
    await h.dm(LENA, 'abschicken');
    const card = await cardOf(h);
    await h.react(KAI, card, '✏️');
    expect(h.card(card)).toContain('Änderung gewünscht');
    await resubmit(h.deps, 1, 'kai');
    await h.queue.drain();
    const thread = h.matrix.messages(ROOMS.medienteam, card);
    expect(thread.filter((m) => m.kind === 'image')).toHaveLength(2);
    expect(thread.some((m) => m.body === 'Neue Version v2 zur Freigabe.')).toBe(
      true,
    );
  });

  it.each([
    ['http', 1],
    ['timeout', 1],
    ['schema', 2], // the AiService retries a schema mismatch once
  ] as const)(
    'AI %s failure in the DM: retry message, nothing changes, resending continues',
    async (mode, times) => {
      await h.dm(
        LENA,
        'Ich will nächsten Freitag einen Lötkurs für Anfänger machen',
      );
      const [convBefore] = await h.db.db.select().from(conversations);
      const [postBefore] = await h.db.db.select().from(posts);
      const historyBefore = await h.db.db.select().from(history);
      const msg =
        'Nee, den Freitag danach, also 11.12.! 18 Uhr, max. 8 Leute, 5 € fürs Material';
      h.ai.failNext(mode, times);
      expect(await h.dm(LENA, msg)).toEqual([
        'Ich kann deine Nachricht gerade nicht verarbeiten. Bitte versuch es in ein paar Minuten noch mal.',
      ]);
      const [convAfter] = await h.db.db.select().from(conversations);
      const [postAfter] = await h.db.db.select().from(posts);
      expect(convAfter.state).toEqual(convBefore.state);
      expect(postAfter.facts).toEqual(postBefore.facts);
      expect(await h.db.db.select().from(history)).toHaveLength(
        historyBefore.length,
      );
      expect(h.ai.status().lastError).toBe(`interpret: ${mode}`);
      // typing was shown while the AI worked, and switched off again
      expect(h.matrix.typing.at(-1)).toEqual({
        roomId: ROOMS.dmLena,
        typing: false,
      });
      expect(await h.dm(LENA, msg)).toEqual([
        'Alles klar, Freitag 11.12. · 18:00 · 8 Plätze · 5 € Material.\nHast du ein Foto dazu? Schick es einfach hier rein.',
      ]);
    },
  );

  it('drops AI values that fail validation and asks for the field again', async () => {
    h.ai.addRules({
      match: 'am 30. Februar',
      result: { facts: { date: '2026-02-30' } },
    });
    await h.dm(LENA, 'Ich will am 11.12. einen Lötkurs machen');
    await h.dm(LENA, '1');
    await h.dm(LENA, 'Wir löten Abzeichen.');
    expect(await h.dm(LENA, 'am 30. Februar')).toEqual([
      'Das Datum konnte ich nicht zuordnen.\nUm wie viel Uhr geht’s los?',
    ]);
    h.ai.addRules({
      match: 'um 25 Uhr',
      result: { facts: { startTime: '25:00' } },
    });
    expect(await h.dm(LENA, 'um 25 Uhr')).toEqual([
      'Die Uhrzeit konnte ich nicht zuordnen.\nUm wie viel Uhr geht’s los?',
    ]);
    const [p] = await h.db.db.select().from(posts);
    expect(p.facts.date).toBe('2026-12-11');
    expect(p.facts.startTime).toBeUndefined();
  });

  it('a failed text generation keeps the draft; "nochmal" builds the summary', async () => {
    await h.dm(LENA, 'Ich will am 11.12. einen Lötkurs machen');
    await h.dm(LENA, '1');
    await h.dm(LENA, 'Wir löten Abzeichen.');
    await h.dm(LENA, '18 Uhr, 8 Plätze, kostenlos');
    h.ai.failNext('http', 1, 'texts');
    expect(await h.dm(LENA, 'nein')).toEqual([
      'Kein Problem, dann ohne Foto.',
      'Die Texte fehlen noch. Schreib „nochmal“, dann versuche ich es erneut.',
    ]);
    // no template-only texts were stored
    expect(await h.db.db.select().from(channelPosts)).toHaveLength(0);
    const summary = await h.dm(LENA, 'nochmal');
    expect(summary[0]).toContain('Super, so schicke ich es ans Medienteam:');
    expect(await h.dm(LENA, 'passt, schick’s ab')).toEqual([
      'Ist beim Medienteam 🙌 Fragen, Änderungswünsche und die Links bekommst du hier von mir.',
    ]);
  });

  it('understands commands in free wording and confirms destructive ones', async () => {
    expect((await h.dm(LENA, 'Was kannst du eigentlich?'))[0]).toContain(
      'So funktioniert’s',
    );
    await h.dm(LENA, 'Ich will am 11.12. einen Lötkurs machen');
    expect(await h.dm(LENA, 'Lass das, ich will das doch nicht mehr')).toEqual([
      'Deinen Entwurf „Lötkurs“ verwerfen? (ja/nein)',
    ]);
    expect(await h.dm(LENA, 'nein')).toEqual([
      'Okay, dann machen wir weiter.\nWas möchtest du einreichen?\n1️⃣ Event (ein Termin im Attraktor)\n2️⃣ Projekt (etwas, das du gebaut hast)',
    ]);
    const [p] = await h.db.db.select().from(posts);
    expect(p.status).toBe('sammeln');
    expect((await h.dm(LENA, 'neu'))[0]).toBe(
      'Du hast schon einen Entwurf „Lötkurs“. Verwerfen und neu anfangen? (ja/nein)',
    );
    expect(await h.dm(LENA, 'ja')).toEqual([
      'Hi Lena! Erzähl einfach, was du vorhast oder gemacht hast. Ein Satz reicht.',
    ]);
    const [after] = await h.db.db.select().from(posts);
    expect(after.status).toBe('verworfen');
  });

  it('a new post while a finished draft waits asks first and keeps the message', async () => {
    await collectEvent(h);
    const wish =
      'Ich möchte einen Blogbeitrag für die nächste Maker Faire machen, wo Attraktor wieder einen Stand hat.';
    expect(await h.dm(LENA, wish)).toEqual([
      'Dein Entwurf „Lötkurs für Anfänger“ ist noch nicht abgeschickt. Verwerfen und neu anfangen? (ja/nein) Soll er erst ans Medienteam, antworte „abschicken“ und schreib mir danach den neuen Beitrag.',
    ]);
    let [old] = await h.db.db.select().from(posts);
    expect(old.facts.title).toBe('Lötkurs für Anfänger');
    // "ja": the old draft goes, the message starts the new one.
    const r = await h.dm(LENA, 'ja');
    expect(r.join('\n')).toContain('Attraktor-Stand auf der Maker Faire');
    const all = await h.db.db.select().from(posts).orderBy(posts.id);
    [old] = all;
    expect(old.status).toBe('verworfen');
    expect(all[1].facts.title).toBe('Attraktor-Stand auf der Maker Faire');
  });

  it('"abschicken" to "neu anfangen?" submits the finished draft', async () => {
    await collectEvent(h);
    await h.dm(
      LENA,
      'Ich möchte einen Blogbeitrag für die nächste Maker Faire machen, wo Attraktor wieder einen Stand hat.',
    );
    const r = await h.dm(LENA, 'abschicken');
    expect(r[0]).toBe('Okay, dann machen wir weiter.');
    const [p] = await h.db.db.select().from(posts);
    expect(p.status).not.toBe('sammeln');
    expect(p.status).not.toBe('verworfen');
  });

  it('takes a repeated cancel command as the yes to "verwerfen?"', async () => {
    await h.dm(LENA, 'Ich will am 11.12. einen Lötkurs machen');
    expect(await h.dm(LENA, 'abbrechen')).toEqual([
      'Deinen Entwurf „Lötkurs“ verwerfen? (ja/nein)',
    ]);
    expect(await h.dm(LENA, 'weg damit')).toEqual([
      'Okay, den Entwurf habe ich verworfen. Schreib einfach, wenn du etwas Neues hast.',
    ]);
    const [p] = await h.db.db.select().from(posts);
    expect(p.status).toBe('verworfen');
  });

  it('applies a title change even when the AI files it as a text change', async () => {
    await collectEvent(h);
    const r = await h.dm(LENA, 'Der Titel soll lieber „Lötabend“ heißen');
    expect(r[0]).toBe('Alles klar: Lötabend.');
    expect(r[1]).toContain(
      'Super, so schicke ich es ans Medienteam:\n\nLötabend',
    );
    const [p] = await h.db.db.select().from(posts);
    expect(p.facts.title).toBe('Lötabend');
  });

  it('turns a text change wish and a note in review into the right actions', async () => {
    await collectEvent(h);
    const before = h.ai.calls.filter((c) => c.kind === 'texts').length;
    const r = await h.dm(LENA, 'Mach den Text bitte etwas lustiger');
    expect(r.at(-1)).toBe(
      'Ich habe die Texte angepasst. Antworte „abschicken“ oder ergänze im Browser eine Notiz fürs Medienteam.',
    );
    const texts = h.ai.calls.filter((c) => c.kind === 'texts');
    expect(texts).toHaveLength(before + 1);
    expect(texts.at(-1)!.input['aenderungswunsch']).toBe('etwas lustiger');
    await h.dm(LENA, 'Bitte nicht vor Montag posten');
    const [p] = await h.db.db.select().from(posts);
    // stored verbatim, not the AI's paraphrase
    expect(p.note).toBe('Bitte nicht vor Montag posten');
  });

  // The real test chat: the model read the criticism as "nein" and then
  // "Schreib alles neu" as "abschicken" – the post went to the Medienteam.
  it('never submits a rewrite wish, however the AI reads it', async () => {
    h.ai.addRules(
      {
        match: 'Sounds terrible and has spelling/syntax issues',
        result: { intent: 'confirm_no' },
      },
      { match: 'Schreib alles neu', result: { intent: 'confirm_submit' } },
      { match: 'Nein', result: { intent: 'confirm_no' } },
    );
    await collectEvent(h);
    const texts = () => h.ai.calls.filter((c) => c.kind === 'texts');
    const before = texts().length;
    const adjusted =
      'Ich habe die Texte angepasst. Antworte „abschicken“ oder ergänze im Browser eine Notiz fürs Medienteam.';

    // "nein" with the criticism: the criticism is the wish.
    let r = await h.dm(LENA, 'Sounds terrible and has spelling/syntax issues');
    expect(r.at(-1)).toBe(adjusted);
    expect(texts()).toHaveLength(before + 1);
    expect(texts().at(-1)!.input['aenderungswunsch']).toBe(
      'Sounds terrible and has spelling/syntax issues',
    );

    // A wish right after the summary.
    r = await h.dm(LENA, 'Schreib alles neu');
    expect(r.at(-1)).toBe(adjusted);
    expect(texts().at(-1)!.input['aenderungswunsch']).toBe('Schreib alles neu');

    // After a plain "Nein" the AI is told to expect the wish …
    r = await h.dm(LENA, 'Nein');
    expect(r).toEqual([
      'Okay, noch nicht. Schreib mir, was ich ändern soll, oder „abbrechen“, um den Entwurf zu verwerfen.',
    ]);
    r = await h.dm(LENA, 'Schreib alles neu');
    const interp = h.ai.calls.filter((c) => c.kind === 'interpret').at(-1)!;
    expect(interp.input['kontext']).toMatchObject({ erwartet: 'text_change' });
    expect(r.at(-1)).toBe(adjusted);

    let [p] = await h.db.db.select().from(posts);
    expect(p.status).toBe('sammeln');
    expect(texts()).toHaveLength(before + 3);

    // … and "abschicken" still submits.
    await h.dm(LENA, 'Nein');
    await h.dm(LENA, 'abschicken');
    [p] = await h.db.db.select().from(posts);
    expect(p.status).toBe('zur_freigabe');
  });

  describe('Meetup candidate question (AI reads the reply)', () => {
    async function ask(): Promise<string> {
      await collectEvent(h);
      await h.dm(LENA, 'abschicken');
      const card = await cardOf(h);
      await h.react(KAI, card, '👍');
      h.meetup.events.push(
        { id: '1001', title: 'Lötkurs', start: '2026-12-11T18:00' },
        { id: '1002', title: 'Löten für Kids', start: '2026-12-11T18:30' },
      );
      await h.runMeetupPoll();
      return card;
    }
    const meetupRow = async () =>
      (
        await h.db.db
          .select()
          .from(channelPosts)
          .where(eq(channelPosts.channel, 'meetup'))
      )[0];

    it('"das zweite" links the second candidate', async () => {
      const card = await ask();
      await h.threadReply(MIRA, card, 'das zweite');
      expect((await meetupRow()).url).toBe(
        'https://www.meetup.com/attraktor/events/1002/',
      );
      const reply = h.ai.calls.filter((c) => c.kind === 'candidate').at(-1)!;
      expect(reply.input['antwort']).toBe('das zweite');
      expect(JSON.stringify(reply.input['kandidaten'])).toContain(
        'Löten für Kids',
      );
      expect(reply.prompt).not.toMatch(/@\w+:localhost|uid|1002/);
    });

    it('"keins" closes the question; an unrelated reply is a normal thread reply', async () => {
      const card = await ask();
      await h.threadReply(MIRA, card, 'Ist der Raum schon gebucht?');
      expect((await meetupRow()).status).toBe('kopieren');
      const log = await h.db.db.select().from(history);
      expect(log.map((e) => e.message)).toContain(
        'Kommentar: „Ist der Raum schon gebucht?“',
      );
      await h.threadReply(MIRA, card, 'keins');
      expect(h.matrix.messages(ROOMS.medienteam, card).at(-1)?.body).toBe(
        'Okay, ich suche weiter im Feed. Den Link kannst du auch im Browser eintragen.',
      );
      // the question is closed: the next reply is not sent to the AI
      const calls = h.ai.calls.length;
      await h.threadReply(MIRA, card, '1');
      expect(h.ai.calls.length).toBe(calls);
      expect((await meetupRow()).status).toBe('kopieren');
    });

    it('an AI failure answers in the thread and changes nothing', async () => {
      const card = await ask();
      h.ai.failNext('http', 1, 'candidate');
      await h.threadReply(MIRA, card, '1');
      expect(h.matrix.messages(ROOMS.medienteam, card).at(-1)?.body).toBe(
        'Ich kann deine Nachricht gerade nicht verarbeiten. Bitte versuch es in ein paar Minuten noch mal.',
      );
      expect((await meetupRow()).status).toBe('kopieren');
      await h.threadReply(MIRA, card, '1');
      expect((await meetupRow()).url).toBe(
        'https://www.meetup.com/attraktor/events/1001/',
      );
      // every Medienteam reply to the open question went through the AI
      const replies = h.sentTexts.filter((m) => m.thread).map((m) => m.text);
      expect(
        h.ai.calls
          .filter((c) => c.kind === 'candidate')
          .map((c) => c.input['antwort']),
      ).toEqual(replies);
    });
  });

  it('"Erneut zur Freigabe" with changed facts rewrites the texts in the worker, keeping hand edits', async () => {
    await collectEvent(h);
    await h.dm(LENA, 'abschicken');
    const card = await cardOf(h);
    await h.react(KAI, card, '✏️');
    await editChannelText(
      h.deps,
      1,
      'instagram',
      { textDe: 'Von Hand geschrieben' },
      'kai',
    );
    await editFacts(h.deps, 1, { startTime: '19:00' }, 'kai');
    const before = h.ai.calls.filter((c) => c.kind === 'texts').length;
    await resubmit(h.deps, 1, 'kai');
    await h.queue.drain();
    expect(h.ai.calls.filter((c) => c.kind === 'texts')).toHaveLength(
      before + 1,
    );
    const rows = await h.db.db.select().from(channelPosts);
    expect(rows.find((c) => c.channel === 'instagram')!.textDe).toBe(
      'Von Hand geschrieben',
    );
    expect(rows.find((c) => c.channel === 'meetup')!.textDe).toContain(
      'Wir löten Abzeichen.',
    );
    // unchanged facts: no new texts
    await h.react(KAI, card, '✏️');
    await resubmit(h.deps, 1, 'kai');
    await h.queue.drain();
    expect(h.ai.calls.filter((c) => c.kind === 'texts')).toHaveLength(
      before + 1,
    );
  });

  it('rewrites the texts when the Redaktion changes facts under review', async () => {
    await collectEvent(h);
    await h.dm(LENA, 'abschicken');
    const before = h.ai.calls.filter((c) => c.kind === 'texts').length;
    await editFacts(h.deps, 1, { endTime: '20:30' }, 'kai');
    const [p] = await h.db.db.select().from(posts);
    expect(p.textsFacts?.endTime).toBeUndefined();
    await h.queue.drain();
    expect(h.ai.calls.filter((c) => c.kind === 'texts')).toHaveLength(
      before + 1,
    );
    const [after] = await h.db.db.select().from(posts);
    expect(after.textsFacts?.endTime).toBe('20:30');
  });

  it('shows "Texte konnten nicht erstellt werden" after the last retry and tells the author', async () => {
    await collectEvent(h);
    await h.dm(LENA, 'abschicken');
    const card = await cardOf(h);
    await h.react(KAI, card, '✏️');
    await editFacts(h.deps, 1, { startTime: '19:00' }, 'kai');
    h.ai.failNext('http', 3, 'texts'); // in-memory queue: 1 + 2 retries
    await resubmit(h.deps, 1, 'kai');
    await h.queue.drain();
    const [p] = await h.db.db.select().from(posts);
    expect(p.textsError).toBe('http');
    expect(h.matrix.messages(ROOMS.dmLena).at(-1)?.body).toBe(
      'Die Texte für „Lötkurs für Anfänger“ konnten gerade nicht neu erstellt werden. Das Medienteam versucht es später noch einmal.',
    );
    // Old texts (still 18:00) must not be approved for the 19:00 facts.
    const blocked = await approvePost(h.deps, {
      postId: 1,
      approverUsername: 'mira',
      approverIsMedienteam: true,
      version: 2,
      via: 'web',
    });
    expect(blocked.kind).toBe('blocked');
    await retryTexts(h.deps, 1, 'mira');
    await h.queue.drain();
    const [fixed] = await h.db.db.select().from(posts);
    expect(fixed.textsError).toBeNull();
    expect(fixed.textsFacts?.startTime).toBe('19:00');
  });
});
