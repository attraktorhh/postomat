import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { posts } from '@postomat/db';
import { Harness } from '../src/harness.ts';
import {
  MAX_TURNS,
  playChat,
  SCENARIOS,
  type ChatResult,
} from '../src/member-chats.ts';

/**
 * The member chats of the chat benchmark (e2e:chat-bench), here with the
 * scripted AI: the adaptive member and the dialog have to reach the end of
 * every chat, and the post has to hold what the member said.
 */
describe('member chats', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await new Harness().start();
  }, 30000);
  afterEach(async () => {
    try {
      h.assertNoErrors();
    } finally {
      await h.stop();
    }
  });

  const scenario = (prefix: string) =>
    SCENARIOS.find((s) => s.name.startsWith(prefix))!;
  const play = async (prefix: string): Promise<ChatResult> => {
    const chat = await playChat(h, scenario(prefix));
    expect(chat.done, transcript(chat)).toBe(true);
    expect(chat.turns.length).toBeLessThan(MAX_TURNS);
    // The script answers what the bot asks; a misunderstanding means the
    // dialog and the member drifted apart.
    expect(transcript(chat)).not.toContain('nicht ganz verstanden');
    return chat;
  };
  const onlyPost = async () => {
    const rows = await h.db.db.select().from(posts);
    expect(rows).toHaveLength(1);
    return rows[0];
  };

  it('Lötkurs: correction, photo, text wish, submit', async () => {
    const chat = await play('Lötkurs');
    expect(transcript(chat)).toContain('Personen erkennbar');
    expect(transcript(chat)).toContain('Ich habe die Texte angepasst');
    const p = await onlyPost();
    expect(p.status).toBe('zur_freigabe');
    expect(p.type).toBe('event');
    expect(p.facts).toMatchObject({
      title: 'Lötkurs für Anfänger',
      date: '2026-12-11',
      startTime: '18:00',
      places: 8,
      costs: '5 € Material',
    });
    const wish = h.ai.calls.filter((c) => c.kind === 'texts').at(-1);
    expect(wish?.input['aenderungswunsch']).toContain('Lötkolben');
  });

  it('Nixie-Uhr: project with the trickiest part and a photo', async () => {
    const chat = await play('Nixie');
    expect(transcript(chat)).toContain('keine Personen erkennbar');
    const p = await onlyPost();
    expect(p.status).toBe('zur_freigabe');
    expect(p.type).toBe('projekt');
    expect(p.facts).toMatchObject({ title: 'Nixie-Uhr' });
    expect(p.facts.trickiest).toContain('170 V');
  });

  it('Repair Café: everything in one sentence, time corrected at the review', async () => {
    await play('Repair');
    const p = await onlyPost();
    expect(p.status).toBe('zur_freigabe');
    expect(p.facts).toMatchObject({
      title: 'Repair Café',
      date: '2026-12-05',
      startTime: '15:00',
      costs: 'kostenlos',
    });
  });

  it('Postomat (real test chat): one answer in two messages, no photo loop, criticism rewrites the texts', async () => {
    const chat = await play('Postomat');
    const said = (user: string) => chat.turns.find((t) => t.user === user);
    // "…ohne vor" + "Cloud" sent quickly: one AI call, one answer.
    const burst = chat.turns.find((t) => t.user.includes('⏎'));
    expect(burst?.bot.join('\n')).toContain('ein Foto davon');
    const reads = h.ai.calls.filter((c) => c.kind === 'interpret');
    expect(reads.map((c) => c.input['nachricht'] ?? c.input['text'])).toContain(
      'Es mit einer kleinen lokalen ki zum laufen zu kriegen ohne vor\nCloud',
    );
    // Every "hab keins" says why and how to go on, not the bare question again.
    for (const no of ['Ich hab kleines', 'Ich habe keines', 'Geht nicht'])
      expect(said(no)?.bot.join('\n')).toContain(
        'Ohne Foto kann ich ein Projekt leider nicht einreichen.',
      );
    // The criticism is a text wish: the texts are rewritten.
    expect(
      said('Sounds terrible and has spelling/syntax issues')?.bot.join('\n'),
    ).toContain('Ich habe die Texte angepasst');
    const wish = h.ai.calls.filter((c) => c.kind === 'texts').at(-1);
    expect(wish?.input['aenderungswunsch']).toContain('Rechtschreibung');
    const p = await onlyPost();
    expect(p.status).toBe('zur_freigabe');
    expect(p.type).toBe('projekt');
    // In the member's own words, whatever the model made of it.
    expect(p.facts.trickiest).toBe(
      'Es mit einer kleinen lokalen ki zum laufen zu kriegen ohne vor Cloud',
    );
  });

  it('3D-Druck: the member discards the draft', async () => {
    const chat = await play('3D-Druck');
    expect(chat.turns.at(-1)?.bot.join('\n')).toContain('verworfen');
    const rows = await h.db.db.select().from(posts);
    expect(rows.every((p) => p.status === 'verworfen')).toBe(true);
  });
});

function transcript(chat: ChatResult): string {
  return chat.turns.map((t) => `> ${t.user}\n${t.bot.join('\n')}`).join('\n\n');
}
