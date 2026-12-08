import { describe, expect, it } from 'vitest';
import {
  advanceDialog,
  expectedAnswer,
  initialDialogState,
  interpretContext,
  isBareNo,
  isComplete,
  openQuestion,
  readsAsChangeWish,
  readsAsNewPost,
  readsAsSubmit,
  NOT_UNDERSTOOD,
  PHOTO_REQUIRED_PROJEKT,
  REVIEW_NOT_YET,
  TEXTS_PENDING,
  TEXT_CHANGE_QUESTION,
  type DialogDeps,
  type DialogState,
} from '../src/dialog/dialog.ts';
import { CONSENT_QUESTION } from '../src/consent.ts';
import {
  emptyAiFacts,
  type AiFacts,
  type Interpretation,
} from '../src/interpretation.ts';

const NOW = new Date('2026-11-23T13:02:00Z'); // Monday
const deps: DialogDeps = { now: NOW, displayName: 'Lena' };

type Step =
  | number
  | (Partial<Omit<Interpretation, 'facts'>> & { facts?: Partial<AiFacts> });

const interp = (s: Exclude<Step, number>): Interpretation => ({
  intent: s.intent ?? 'provide_info',
  type: s.type ?? null,
  facts: { ...emptyAiFacts(), ...(s.facts ?? {}) },
  consent: s.consent ?? null,
  instruction: s.instruction ?? null,
  text: s.text ?? null,
});

function run(steps: Step[], start: DialogState = initialDialogState()) {
  let state = start;
  const replies: string[][] = [];
  const effects: string[] = [];
  for (const s of steps) {
    const r = advanceDialog(
      state,
      typeof s === 'number'
        ? { kind: 'photo', photoId: s }
        : { kind: 'message', interpretation: interp(s) },
      deps,
    );
    state = r.state;
    replies.push(r.replies);
    effects.push(...r.effects.map((e) => e.kind));
  }
  return { state, replies, last: replies.at(-1) ?? [], effects };
}

const walkthrough: Step[] = [
  {
    type: 'event',
    facts: {
      title: 'Lötkurs für Anfänger',
      description: 'An einem Abend lötest du dein eigenes Abzeichen.',
      date: '2026-11-27',
      isWorkshop: true,
    },
  },
  {
    facts: {
      date: '2026-12-11',
      startTime: '18:00',
      places: 8,
      costs: '5 € Material',
    },
  },
];

describe('AI-driven dialog', () => {
  it('greets on smalltalk', () => {
    const { last, state } = run([{ intent: 'smalltalk_or_thanks' }]);
    expect(last).toEqual([
      'Hi Lena! Erzähl einfach, was du vorhast oder gemacht hast. Ein Satz reicht.',
    ]);
    expect(state.step).toBe('idle');
  });

  it('runs the walkthrough: multi-fact answers skip questions, corrections overwrite', () => {
    const { replies, state } = run(walkthrough);
    expect(replies[0]).toEqual([
      'Cool, ein Workshop! Ich habe verstanden:\n• Lötkurs für Anfänger\n• Freitag, 27.11.\n\nUm wie viel Uhr geht’s los?',
    ]);
    expect(replies[1]).toEqual([
      'Alles klar, Freitag 11.12. · 18:00 · 8 Plätze · 5 € Material.\nHast du ein Foto dazu? Schick es einfach hier rein.',
    ]);
    expect(state.facts).toMatchObject({
      date: '2026-12-11',
      startTime: '18:00',
      places: 8,
      costs: '5 € Material',
      isWorkshop: true,
    });
    expect(state.expecting).toBe('photo');
  });

  it('asks the consent question for a photo and maps the AI consent answer', () => {
    const { replies, effects, state } = run([
      ...walkthrough,
      101,
      { intent: 'answer_consent', consent: 'alle_einverstanden' },
    ]);
    expect(replies[2]).toEqual([`Danke! ${CONSENT_QUESTION}`]);
    expect(replies[3]).toEqual([
      'Alles klar: Personen drauf, alle waren einverstanden.',
    ]);
    expect(effects).toEqual(['set_consent', 'summary']);
    expect(state.step).toBe('review');
  });

  it.each([
    ['alle_einverstanden', 'frei'],
    ['nicht_gefragt', 'einwilligung_fehlt'],
    ['keine_personen', 'frei'],
  ] as const)('consent %s → %s', (answer, consent) => {
    const r = advanceDialog(
      {
        ...run(walkthrough).state,
        expecting: 'consent',
        pendingConsentPhotoIds: [7],
        photoCount: 1,
      },
      {
        kind: 'message',
        interpretation: interp({ intent: 'answer_consent', consent: answer }),
      },
      deps,
    );
    expect(r.effects[0]).toEqual({
      kind: 'set_consent',
      photoIds: [7],
      consent,
    });
  });

  it('re-asks the consent question when the answer is unclear', () => {
    const { last, effects, state } = run([
      ...walkthrough,
      101,
      { intent: 'unclear' },
    ]);
    expect(last).toEqual([`${NOT_UNDERSTOOD}\n${CONSENT_QUESTION}`]);
    expect(effects).toEqual([]);
    expect(state.expecting).toBe('consent');
  });

  it('asks the type when the AI cannot tell, then takes the choice', () => {
    const r = run([{ facts: {} }]);
    expect(r.last[0]).toContain('Was möchtest du einreichen?');
    expect(r.state.expecting).toBe('type');
    const r2 = run([{ intent: 'choose_type', type: 'event' }], r.state);
    expect(r2.last).toEqual(['Wie soll der Titel lauten?']);
  });

  it('asks every question with short answers and skips optional ones in free wording', () => {
    const { replies, effects } = run([
      { intent: 'choose_type', type: 'event' },
      { facts: { title: 'Repair Café' } },
      { facts: { description: 'Wir reparieren.' } },
      { facts: { date: '2026-12-12' } },
      { facts: { startTime: '15:00' } },
      { intent: 'skip_optional' },
      { intent: 'skip_optional' },
      { intent: 'decline_photo' },
    ]);
    expect(replies.map((r) => r[0])).toEqual([
      'Cool, ein Event!\nWie soll der Titel lauten?',
      'Alles klar: Repair Café.\nWorum geht’s? Ein, zwei Sätze reichen.',
      'An welchem Tag ist es?',
      'Alles klar, Samstag 12.12.\nUm wie viel Uhr geht’s los?',
      'Alles klar, 15:00.\nWie viele Plätze gibt es? (Ist es egal, schreib „weiter“.)',
      'Kostet es etwas? Zum Beispiel „5 € Material“ oder „kostenlos“.',
      'Hast du ein Foto dazu? Schick es einfach hier rein.',
      'Kein Problem, dann ohne Foto.',
    ]);
    expect(effects).toEqual(['summary']);
  });

  it('refuses to skip a required question', () => {
    const { last } = run([
      { intent: 'choose_type', type: 'event' },
      { intent: 'skip_optional' },
    ]);
    expect(last).toEqual([
      'Das brauche ich leider noch.\nWie soll der Titel lauten?',
    ]);
    expect(run([{ intent: 'choose_type', type: 'event' }]).last).toEqual([
      'Cool, ein Event!\nWie soll der Titel lauten?',
    ]);
  });

  it('re-asks with a hint when the answer has no usable value', () => {
    const { last } = run([
      {
        type: 'event',
        facts: { title: 'Repair Café', description: 'Wir reparieren.' },
      },
      { facts: {} },
    ]);
    expect(last[0]).toContain('Ich habe kein Datum erkannt');
  });

  it.each([
    [{ date: '2026-02-30' }, 'Das Datum konnte ich nicht zuordnen.'],
    [{ date: '2026-11-20' }, 'Das Datum liegt in der Vergangenheit.'],
    [
      { date: '2026-12-11', startTime: '25:00' },
      'Die Uhrzeit konnte ich nicht zuordnen.',
    ],
  ] as const)('drops invalid AI values %j and asks again', (facts, hint) => {
    const { last, state } = run([
      {
        type: 'event',
        facts: { title: 'Repair Café', description: 'Wir reparieren.' },
      },
      { facts },
    ]);
    expect(last[0]).toContain(hint);
    expect(state.facts.startTime).toBeUndefined();
    if (facts.date !== '2026-12-11') expect(state.facts.date).toBeUndefined();
    expect(last[0]).toMatch(
      /An welchem Tag ist es\?|Um wie viel Uhr geht’s los\?/,
    );
  });

  it('drops an end time before the start time', () => {
    const { state, last } = run([
      {
        type: 'event',
        facts: { title: 'X', description: 'Y.', date: '2026-12-11' },
      },
      { facts: { startTime: '18:00', endTime: '17:00' } },
    ]);
    expect(state.facts.startTime).toBe('18:00');
    expect(state.facts.endTime).toBeUndefined();
    expect(last[0]).toContain('Das Ende liegt vor dem Beginn');
  });

  it('runs the Projekt flow and requires a photo', () => {
    const { replies, effects } = run([
      { type: 'projekt', facts: { title: 'Nixie-Uhr' } },
      { facts: { description: 'Eine Uhr mit alten Röhren.' } },
      { facts: { trickiest: 'Die Hochspannung.' } },
      { intent: 'decline_photo' },
      7,
      { intent: 'answer_consent', consent: 'nicht_gefragt' },
    ]);
    expect(replies[0][0]).toContain('Cool, ein Projekt!');
    expect(replies[0][0]).toContain('Was hast du gebaut?');
    expect(replies[1][0]).toBe('Was war das Kniffligste?');
    // "Hab keins": a Projekt needs a photo; say so and offer the way out.
    expect(replies[3]).toEqual([PHOTO_REQUIRED_PROJEKT]);
    expect(effects).toEqual(['set_consent', 'summary']);
  });

  it('applies facts the AI filed as a text change (collect and review)', () => {
    const collect = run(walkthrough.slice(0, 2));
    expect(collect.state.step).toBe('collect');
    const c = advanceDialog(
      collect.state,
      {
        kind: 'message',
        interpretation: interp({
          intent: 'request_text_change',
          instruction: 'Titel ändern',
          facts: { title: 'Lötabend' },
        }),
      },
      deps,
    );
    expect(c.state.facts.title).toBe('Lötabend');
    expect(c.replies.join('\n')).not.toContain(NOT_UNDERSTOOD);

    const review = run([...walkthrough, { intent: 'decline_photo' }]).state;
    const r = advanceDialog(
      review,
      {
        kind: 'message',
        interpretation: interp({
          intent: 'request_text_change',
          instruction: 'Titel ändern',
          facts: { title: 'Lötabend' },
        }),
      },
      deps,
    );
    expect(r.state.facts.title).toBe('Lötabend');
    // the wish travels with the new facts into the text rewrite
    expect(r.effects).toEqual([
      { kind: 'change_request', instruction: 'Titel ändern' },
    ]);

    // isWorkshop alone stays a text change wish
    const w = advanceDialog(
      review,
      {
        kind: 'message',
        interpretation: interp({
          intent: 'request_text_change',
          instruction: 'sag, dass es ein Workshop ist',
          facts: { isWorkshop: true },
        }),
      },
      deps,
    );
    expect(w.effects[0]).toMatchObject({ kind: 'change_request' });
  });

  it('gives the AI the open confirmation as the question', () => {
    const review = run([...walkthrough, { intent: 'decline_photo' }]).state;
    const ctx = interpretContext(
      { ...review, pendingConfirmation: 'cancel' },
      { pendingConfirmation: 'Deinen Entwurf „X“ verwerfen? (ja/nein)' },
    );
    expect(ctx.expecting).toBe('confirmation');
    expect(ctx.question).toBe('Deinen Entwurf „X“ verwerfen? (ja/nein)');
  });

  it('turns change wishes and notes in review into effects', () => {
    const review = run([...walkthrough, { intent: 'decline_photo' }]).state;
    expect(review.step).toBe('review');
    const change = advanceDialog(
      review,
      {
        kind: 'message',
        interpretation: interp({
          intent: 'request_text_change',
          instruction: 'lustiger',
        }),
      },
      deps,
    );
    expect(change.effects).toEqual([
      { kind: 'change_request', instruction: 'lustiger' },
    ]);
    const note = advanceDialog(
      review,
      {
        kind: 'message',
        interpretation: interp({
          intent: 'note_for_team',
          text: 'bitte erst ab Montag',
        }),
      },
      deps,
    );
    expect(note.effects).toEqual([{ kind: 'note' }]);
    expect(note.replies[0]).toContain('Notiz fürs Medienteam');
    const thanks = advanceDialog(
      review,
      {
        kind: 'message',
        interpretation: interp({ intent: 'smalltalk_or_thanks' }),
      },
      deps,
    );
    expect(thanks.effects).toEqual([]);
  });

  it('re-sends the summary when facts change in review', () => {
    const review = run([...walkthrough, { intent: 'decline_photo' }]).state;
    const r = advanceDialog(
      review,
      {
        kind: 'message',
        interpretation: interp({ facts: { startTime: '19:00' } }),
      },
      deps,
    );
    expect(r.replies).toEqual(['Alles klar, 19:00.']);
    expect(r.effects).toEqual([{ kind: 'summary' }]);
  });

  it('retries a failed summary on "nochmal"', () => {
    const review = {
      ...run([...walkthrough, { intent: 'decline_photo' }]).state,
      summaryPending: true,
    };
    expect(expectedAnswer(review)).toBe('retry');
    const r = advanceDialog(
      review,
      { kind: 'message', interpretation: interp({ intent: 'retry' }) },
      deps,
    );
    expect(r.effects).toEqual([{ kind: 'summary' }]);
  });

  it('says it did not understand and repeats the open question', () => {
    const { last } = run([
      { type: 'event', facts: { title: 'X', description: 'Y.' } },
      { intent: 'unclear' },
    ]);
    expect(last).toEqual([`${NOT_UNDERSTOOD}\nAn welchem Tag ist es?`]);
  });

  it('builds the AI context without names', () => {
    const s = run(walkthrough).state;
    const ctx = interpretContext(s, { openRueckfrage: null });
    expect(ctx).toMatchObject({
      expecting: 'photo',
      question: 'Hast du ein Foto dazu? Schick es einfach hier rein.',
      type: 'event',
      hasPhoto: false,
    });
    expect(JSON.stringify(ctx)).not.toContain('Lena');
    expect(openQuestion(initialDialogState())).toContain('Erzähl mir');
  });
});

describe('dialog edge cases (review findings)', () => {
  const review = () => run([...walkthrough, { intent: 'decline_photo' }]).state;
  const msg = (s: Exclude<Step, number>) => ({
    kind: 'message' as const,
    interpretation: interp(s),
  });

  it('a photo while the type question is open leads back to the type, never to a summary', () => {
    const r = run([
      { facts: { title: 'Irgendwas' } },
      101,
      { intent: 'answer_consent', consent: 'keine_personen' },
    ]);
    expect(r.effects).toEqual(['set_consent']);
    expect(r.state.step).toBe('type');
    expect(r.state.expecting).toBe('type');
    expect(r.last[0]).toContain('Was möchtest du einreichen?');
    expect(isComplete(r.state)).toBe(false);
    expect(isComplete(review())).toBe(true);
  });

  it('a photo closes an open "verwerfen?" so the consent answer cannot discard the draft', () => {
    const s = { ...review(), pendingConfirmation: 'cancel' as const };
    const r = advanceDialog(s, { kind: 'photo', photoId: 5 }, deps);
    expect(r.state.pendingConfirmation).toBeNull();
    expect(expectedAnswer(r.state)).toBe('consent');
    expect(r.replies).toEqual([`Danke! ${CONSENT_QUESTION}`]);
  });

  it('keeps the wish when a text change also changes a fact', () => {
    const r = advanceDialog(
      review(),
      msg({
        intent: 'request_text_change',
        instruction: 'lockerer schreiben',
        facts: { date: '2026-12-12' },
      }),
      deps,
    );
    expect(r.state.facts.date).toBe('2026-12-12');
    expect(r.replies.join('\n')).toContain('Samstag 12.12.');
    expect(r.effects).toEqual([
      { kind: 'change_request', instruction: 'lockerer schreiben' },
    ]);
  });

  it('a text wish that repeats a known fact is a plain text wish, not "nicht verstanden"', () => {
    const r = advanceDialog(
      review(),
      msg({
        intent: 'request_text_change',
        instruction: 'erwähn, dass es 5 € kostet',
        facts: { costs: '5 € Material' },
      }),
      deps,
    );
    expect(r.replies.join('\n')).not.toContain(NOT_UNDERSTOOD);
    expect(r.effects).toEqual([
      { kind: 'change_request', instruction: 'erwähn, dass es 5 € kostet' },
    ]);
  });

  it('"Text ändern" without a wish asks what should change; the next message is the wish', () => {
    const url = 'http://localhost:3000/b/7';
    const r = advanceDialog(review(), msg({ intent: 'request_text_change' }), {
      ...deps,
      postUrl: url,
    });
    expect(r.effects).toEqual([]);
    expect(r.replies).toEqual([TEXT_CHANGE_QUESTION(url)]);
    expect(r.replies[0]).toContain('Was soll anders sein?');
    expect(r.state.awaitingTextChange).toBe(true);
    expect(interpretContext(r.state, {}).question).toContain(
      'Was soll anders sein?',
    );
    // however the AI files the answer, it is the wish (the caller uses the message text)
    const r2 = advanceDialog(r.state, msg({ intent: 'unclear' }), deps);
    expect(r2.effects).toEqual([{ kind: 'change_request', instruction: '' }]);
    expect(r2.state.awaitingTextChange).toBe(false);
    const r3 = advanceDialog(
      r.state,
      msg({ intent: 'request_text_change', instruction: 'Lötkolben erwähnen' }),
      deps,
    );
    expect(r3.effects).toEqual([
      { kind: 'change_request', instruction: 'Lötkolben erwähnen' },
    ]);
  });

  it('a workshop change in review is a fact change (echo + new summary)', () => {
    const s = { ...review(), facts: { ...review().facts, isWorkshop: false } };
    const r = advanceDialog(s, msg({ facts: { isWorkshop: true } }), deps);
    expect(r.replies).toEqual(['Alles klar, ich schreibe es als Workshop.']);
    expect(r.effects).toEqual([{ kind: 'summary' }]);
  });

  it('says the greeting hint only once when the first message is unclear or a note', () => {
    for (const intent of ['unclear', 'note_for_team'] as const) {
      const { last } = run([{ intent }]);
      expect(last).toEqual([
        `${NOT_UNDERSTOOD}\nErzähl mir erst in einem Satz, was du vorhast.`,
      ]);
    }
  });

  it('"nein" to the summary is understood; the next message is the wish', () => {
    const r = advanceDialog(review(), msg({ intent: 'confirm_no' }), deps);
    expect(r.replies).toEqual([REVIEW_NOT_YET]);
    expect(r.effects).toEqual([]);
    // However the AI files "die Rechtschreibung", it is the text wish.
    const wish = advanceDialog(r.state, msg({ intent: 'unclear' }), deps);
    expect(wish.effects).toEqual([{ kind: 'change_request', instruction: '' }]);
  });

  it('after "nein" the AI is told to expect the wish, not a submit', () => {
    const r = advanceDialog(review(), msg({ intent: 'confirm_no' }), deps);
    expect(expectedAnswer(r.state)).toBe('text_change');
    expect(interpretContext(r.state, {}).question).toBe(TEXT_CHANGE_QUESTION());
    // A wish without an instruction is the member's own message.
    const wish = advanceDialog(
      r.state,
      msg({ intent: 'request_text_change' }),
      deps,
    );
    expect(wish.effects).toEqual([{ kind: 'change_request', instruction: '' }]);
    expect(expectedAnswer(wish.state)).toBe('submit');
  });

  // The real test chat: "Schreib alles neu" was submitted.
  it.each([
    ['abschicken', true],
    ['Abschicken!', true],
    ['passt, schick’s ab', true],
    ['passt so, schick’s ab', true],
    ['ja', true],
    ['👍', true],
    ['Sieht gut aus, raus damit', true],
    ['Schreib alles neu', false],
    ['Sounds terrible and has spelling/syntax issues', false],
    ['nicht abschicken', false],
    ['Schick es ab, aber korrigier vorher die Fehler', false],
    ['noch nicht', false],
    ['hmm', false],
  ])('readsAsSubmit(%j) = %s', (text, yes) => {
    expect(readsAsSubmit(text)).toBe(yes);
  });

  it.each([
    [
      'Ich möchte einen Blogbeitrag für die nächste makerfaire machen, wo Attraktor wieder einen Stand hat.',
      true,
    ],
    ['ich will noch einen Beitrag über den Lasercutter machen', true],
    ['Lass uns einen neuen Post zum Sommerfest machen', true],
    ['Ich möchte im Beitrag noch die Kosten erwähnen', false],
    ['Ich möchte einen anderen Text im Beitrag', false],
    ['abschicken', false],
  ])('readsAsNewPost(%j) = %s', (text, yes) => {
    expect(readsAsNewPost(text)).toBe(yes);
  });

  it('tells a wish from a plain "nein"', () => {
    expect(readsAsChangeWish('Schreib alles neu')).toBe(true);
    expect(readsAsChangeWish('hmm')).toBe(false);
    expect(isBareNo('Nein')).toBe(true);
    expect(isBareNo('nee.')).toBe(true);
    expect(isBareNo('Nein, klingt furchtbar')).toBe(false);
  });

  it('while the summary is missing the open question asks for "nochmal"', () => {
    const s = { ...review(), summaryPending: true };
    expect(openQuestion(s)).toBe(TEXTS_PENDING);
    const r = advanceDialog(s, msg({ intent: 'unclear' }), deps);
    expect(r.replies).toEqual([`${NOT_UNDERSTOOD}\n${TEXTS_PENDING}`]);
  });

  it('a rejected value in review says the old one was kept', () => {
    const s = review();
    const r = advanceDialog(s, msg({ facts: { date: '2026-11-01' } }), deps);
    expect(r.state.facts.date).toBe(s.facts.date);
    expect(r.effects).toEqual([]);
    expect(r.replies).toEqual([
      'Das Datum liegt in der Vergangenheit.\nIch habe die bisherige Angabe behalten. Schreib mir einen neuen Wert oder antworte „abschicken“.',
    ]);
  });

  it('re-asks the consent question without "Danke!"', () => {
    const { last } = run([...walkthrough, 101, { intent: 'unclear' }]);
    expect(last[0]).not.toContain('Danke');
  });
});
