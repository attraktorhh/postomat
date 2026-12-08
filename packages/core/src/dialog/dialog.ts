import type { Consent, FactKey, PostFacts, PostType } from '../types.ts';
import { factsLineDm } from '../format.ts';
import { weekdayDe, dayMonthDe } from '../time.ts';
import {
  CONSENT_ECHO,
  CONSENT_FROM_ANSWER,
  CONSENT_QUESTION,
} from '../consent.ts';
import {
  validateAiFacts,
  type ExpectedAnswer,
  type Interpretation,
  type InterpretContext,
  type RejectReason,
} from '../interpretation.ts';

/**
 * The Matrix DM dialog as a state machine. It never looks at message text:
 * every member message arrives as an `Interpretation` from the AI
 * (`packages/ai`). Core decides deterministically what to ask next and
 * validates the AI's values.
 */

/** Where the conversation currently is. */
export type DialogStep = 'idle' | 'type' | 'collect' | 'review';

export type Expecting = FactKey | 'type' | 'photo' | 'consent' | null;

/** A destructive command waiting for "ja"/"nein". */
export type PendingConfirmation = 'cancel' | 'new';

export interface DialogState {
  step: DialogStep;
  type?: PostType;
  facts: PostFacts;
  expecting: Expecting;
  /** Optional questions that were asked (and possibly skipped). */
  asked: Array<FactKey | 'photo'>;
  photoCount: number;
  /** Photos waiting for the consent answer. */
  pendingConsentPhotoIds: number[];
  photoDeclined: boolean;
  /** The summary could not be built (AI failure); "nochmal" retries it. */
  summaryPending?: boolean;
  pendingConfirmation?: PendingConfirmation | null;
  /**
   * The message that asked for a new post while a draft was open ("Ich
   * möchte einen Beitrag über …"). After "ja, neu anfangen" it starts the
   * new draft, so the member does not have to write it again.
   */
  pendingNewText?: string | null;
  /** "Text ändern" without saying what: the next message is the wish. */
  awaitingTextChange?: boolean;
}

export const initialDialogState = (): DialogState => ({
  step: 'idle',
  facts: {},
  expecting: null,
  asked: [],
  photoCount: 0,
  pendingConsentPhotoIds: [],
  photoDeclined: false,
  summaryPending: false,
  pendingConfirmation: null,
  pendingNewText: null,
  awaitingTextChange: false,
});

export interface DialogDeps {
  now: Date;
  displayName: string;
  /** Web page of the draft ("im Browser bearbeiten"), when there is one. */
  postUrl?: string;
}

export type DialogInput =
  | { kind: 'message'; interpretation: Interpretation }
  | { kind: 'photo'; photoId: number };

export type DialogEffect =
  | { kind: 'set_consent'; photoIds: number[]; consent: Consent }
  /** All facts are collected: generate texts + banner and send the summary. */
  | { kind: 'summary' }
  /** Member asked for a text change in review. */
  | { kind: 'change_request'; instruction: string }
  /** The message is a note for the Medienteam; the caller stores it verbatim. */
  | { kind: 'note' };

export interface DialogResult {
  state: DialogState;
  replies: string[];
  effects: DialogEffect[];
}

export const GREETING = (name: string) =>
  `Hi ${name}! Erzähl einfach, was du vorhast oder gemacht hast. Ein Satz reicht.`;

export const TYPE_QUESTION =
  'Was möchtest du einreichen?\n1️⃣ Event (ein Termin im Attraktor)\n2️⃣ Projekt (etwas, das du gebaut hast)';

export const NOT_UNDERSTOOD = 'Das hab ich nicht ganz verstanden.';
export const CONFIRM_SUBMIT =
  'Soll ich es so ans Medienteam schicken? Antworte „abschicken“.';
export const THANKS_REPLY =
  'Gern! Antworte „abschicken“, wenn es so ans Medienteam soll.';
export const NOTE_STORED =
  'Ich habe das als Notiz fürs Medienteam gespeichert.';
export const NOTE_STORED_REVIEW = `${NOTE_STORED} Soll sich am Text etwas ändern, schreib es einfach, z. B. „mach den Text kürzer“. Antworte „abschicken“, wenn alles passt.`;
const GREETING_HINT = 'Erzähl mir erst in einem Satz, was du vorhast.';
/** The summary could not be built; "nochmal" (in any wording) retries. */
export const TEXTS_PENDING =
  'Die Texte fehlen noch. Schreib „nochmal“, dann versuche ich es erneut.';
export const REVIEW_NOT_YET =
  'Okay, noch nicht. Schreib mir, was ich ändern soll, oder „abbrechen“, um den Entwurf zu verwerfen.';
const REVIEW_KEPT =
  'Ich habe die bisherige Angabe behalten. Schreib mir einen neuen Wert oder antworte „abschicken“.';
export const TEXT_CHANGE_QUESTION = (url?: string) =>
  `Was soll anders sein? Schreib es einfach, z. B. „bitte erwähnen, dass Lötkolben da sind“.${
    url ? ` Oder bearbeite es im Browser ↗ ${url}` : ''
  }`;

const QUESTIONS: Partial<Record<FactKey, string>> = {
  title: 'Wie soll der Titel lauten?',
  description: 'Worum geht’s? Ein, zwei Sätze reichen.',
  date: 'An welchem Tag ist es?',
  startTime: 'Um wie viel Uhr geht’s los?',
  places: 'Wie viele Plätze gibt es? (Ist es egal, schreib „weiter“.)',
  costs: 'Kostet es etwas? Zum Beispiel „5 € Material“ oder „kostenlos“.',
  trickiest: 'Was war das Kniffligste?',
};
const PROJEKT_DESCRIPTION_QUESTION =
  'Was hast du gebaut? Ein, zwei Sätze reichen.';

/** Said when the answer to the asked question contained nothing usable. */
const RETRY_HINTS: Partial<Record<FactKey, string>> = {
  date: 'Ich habe kein Datum erkannt. Schreib es zum Beispiel so: „11.12.“ oder „nächsten Freitag“.',
  startTime:
    'Ich habe keine Uhrzeit erkannt. Schreib sie zum Beispiel so: „18 Uhr“ oder „18–21 Uhr“.',
  places: 'Wie viele Plätze? Eine Zahl reicht, oder „weiter“.',
  costs: 'Kostet es etwas? Zum Beispiel „5 €“, „kostenlos“ oder „weiter“.',
};

const FIELD_LABELS: Partial<Record<FactKey, string>> = {
  title: 'Titel',
  description: 'Beschreibung',
  costs: 'Kostenhinweis',
  audience: 'Zielgruppe',
  trickiest: 'Kniffligste',
};

const REJECT_HINTS: Record<RejectReason, (key: FactKey) => string> = {
  invalid_date: () => 'Das Datum konnte ich nicht zuordnen.',
  past_date: () => 'Das Datum liegt in der Vergangenheit.',
  invalid_time: () => 'Die Uhrzeit konnte ich nicht zuordnen.',
  end_before_start: () =>
    'Das Ende liegt vor dem Beginn, deshalb habe ich nur die Startzeit übernommen.',
  invalid_places: () => 'Die Anzahl der Plätze konnte ich nicht übernehmen.',
  too_long: (key) =>
    `Das ist mir für ${FIELD_LABELS[key] ? `„${FIELD_LABELS[key]}“` : 'diese Angabe'} zu lang, bitte kürzer.`,
};

export const PHOTO_QUESTION_EVENT =
  'Hast du ein Foto dazu? Schick es einfach hier rein.';
export const PHOTO_QUESTION_PROJEKT =
  'Schick mir bitte ein Foto davon. Für Projekte brauche ich mindestens eins.';
/** "Hab keins" to the photo a Projekt needs: say why and what else is possible. */
export const PHOTO_REQUIRED_PROJEKT =
  'Ohne Foto kann ich ein Projekt leider nicht einreichen. Ein schnelles Handyfoto reicht: Schick mir ein Foto davon, wann du magst, dein Entwurf bleibt gespeichert. Oder schreib „abbrechen“.';

const ORDER: Record<PostType, Array<FactKey | 'photo'>> = {
  event: [
    'title',
    'description',
    'date',
    'startTime',
    'places',
    'costs',
    'photo',
  ],
  projekt: ['title', 'description', 'trickiest', 'photo'],
};
const REQUIRED: Record<PostType, Array<FactKey | 'photo'>> = {
  event: ['title', 'description', 'date', 'startTime'],
  projekt: ['title', 'description', 'trickiest', 'photo'],
};

function hasFact(state: DialogState, key: FactKey | 'photo'): boolean {
  if (key === 'photo') return state.photoCount > 0;
  const v = state.facts[key];
  return v !== undefined && v !== '';
}

const isRequired = (state: DialogState, key: FactKey | 'photo') =>
  !!state.type && REQUIRED[state.type].includes(key);

/** The next thing to ask, or null when everything is collected. */
export function nextQuestion(
  state: DialogState,
): FactKey | 'photo' | 'type' | null {
  if (!state.type) return 'type';
  for (const key of ORDER[state.type]) {
    if (hasFact(state, key)) continue;
    const required = isRequired(state, key);
    if (key === 'photo' && state.photoDeclined && !required) continue;
    if (!required && state.asked.includes(key)) continue;
    return key;
  }
  return null;
}

function questionText(state: DialogState, key: FactKey | 'photo'): string {
  if (key === 'photo')
    return state.type === 'projekt'
      ? PHOTO_QUESTION_PROJEKT
      : PHOTO_QUESTION_EVENT;
  if (key === 'description' && state.type === 'projekt')
    return PROJEKT_DESCRIPTION_QUESTION;
  return QUESTIONS[key] ?? `${key}?`;
}

/** The question the member still has to answer, if any. */
export function openQuestion(state: DialogState): string | undefined {
  if (state.summaryPending) return TEXTS_PENDING;
  if (state.awaitingTextChange) return TEXT_CHANGE_QUESTION();
  if (state.expecting === 'consent') return CONSENT_QUESTION;
  if (state.expecting === 'type') return TYPE_QUESTION;
  if (state.expecting) return questionText(state, state.expecting);
  if (state.step === 'idle') return GREETING_HINT;
  if (state.step === 'review') return CONFIRM_SUBMIT;
  return undefined;
}

/** What the bot waits for, as context for the AI. */
export function expectedAnswer(state: DialogState): ExpectedAnswer {
  if (state.pendingConfirmation) return 'confirmation';
  if (state.summaryPending) return 'retry';
  if (state.expecting) return state.expecting;
  if (state.step === 'review')
    return state.awaitingTextChange ? 'text_change' : 'submit';
  return null;
}

const SUBMIT_WORDS =
  /ab\s*schick|absend|abgeben|einreich|schick|send|submit|passt|\b(ja|jo|jap|jep|yes|yep|ok|okay|gut|super|perfekt|top|klasse|toll|prima|raus|los|go|fertig|done)\b|👍|✅|🚀|👌/iu;
const CHANGE_WORDS =
  /\b(nicht|nein|nee|kein|neu|änder|anders|umschreib|überarbeit|verbesser|korrigier|schlecht|falsch|fehler|schreib|terrible|bad|wrong|not|don'?t|rewrite|change|fix)/iu;

/**
 * Submitting sends the post to the Medienteam, so it needs the member's own
 * words, not only the AI's reading: „abschicken“, „passt“, „ja“, 👍 – and no
 * „nicht“, „neu“, „ändern“, „schreib“. "Schreib alles neu" is no submit.
 */
export function readsAsSubmit(text: string): boolean {
  return (
    SUBMIT_WORDS.test(text) &&
    !CHANGE_WORDS.test(
      text.replace(/\bab\s*schick\w*|schick\S*\s+(es\s+)?ab\b/giu, ''),
    )
  );
}

/** Criticism or a change wish ("klingt furchtbar" has none: the AI decides). */
export function readsAsChangeWish(text: string): boolean {
  return CHANGE_WORDS.test(text);
}

const NEW_POST =
  /\b(ich\s+(möchte|moechte|will|würde\s+gerne?|wuerde\s+gerne?|hätte\s+gerne?)|lass\s+uns|kannst\s+du|können\s+wir)\b[^.!?\n]{0,40}?\b(einen?|noch\s+einen?|neuen?|weiteren?|anderen?)\s+(\p{L}+\s+)?\p{L}*(beitrag|post|event|projekt)\b/iu;

/**
 * The message starts a new post ("Ich möchte einen Blogbeitrag für die
 * Maker Faire machen"). With a finished draft open, a small model read such
 * a message as an unclear answer to „abschicken?“.
 */
export function readsAsNewPost(text: string): boolean {
  return NEW_POST.test(text);
}

/** A plain „nein“ without a wish ("nein", "nö", "noch nicht"). */
export function isBareNo(text: string): boolean {
  return /^\s*(nein|ne|nee|nö|nope|no|noch nicht|not yet|lieber nicht)\s*[.!]*\s*$/iu.test(
    text,
  );
}

/** Type and every required answer are there: the post can be summarized and submitted. */
export function isComplete(state: DialogState): boolean {
  return !!state.type && nextQuestion(state) === null;
}

/** Builds the AI context for the next message (no IDs, no names). */
export function interpretContext(
  state: DialogState,
  extra: {
    openRueckfrage?: string | null;
    pendingConfirmation?: string | null;
    linkInfo?: string | null;
  },
): InterpretContext {
  return {
    expecting: expectedAnswer(state),
    // While a yes/no confirmation is open, that is the question being answered.
    question: extra.pendingConfirmation ?? openQuestion(state),
    type: state.type ?? null,
    facts: state.facts,
    hasPhoto: state.photoCount > 0,
    openRueckfrage: extra.openRueckfrage ?? null,
    pendingConfirmation: extra.pendingConfirmation ?? null,
    linkInfo: extra.linkInfo ?? null,
  };
}

/** Merges new facts; later answers override earlier ones. */
function mergeFacts(
  old: PostFacts,
  add: PostFacts,
): { facts: PostFacts; changed: FactKey[] } {
  const facts: PostFacts = { ...old };
  const changed: FactKey[] = [];
  for (const [k, v] of Object.entries(add) as Array<
    [FactKey, PostFacts[FactKey]]
  >) {
    if (v === undefined || v === '') continue;
    if (facts[k] !== v) changed.push(k);
    (facts as Record<string, unknown>)[k] = v;
  }
  // A new start time can invalidate an older end time.
  if (facts.endTime && facts.startTime && facts.endTime <= facts.startTime) {
    delete facts.endTime;
    if (!changed.includes('startTime')) changed.push('startTime');
  }
  return { facts, changed };
}

/** "Alles klar, Freitag 11.12. · 18:00 …" – the weekday is computed here, not by the AI. */
function understood(
  facts: PostFacts,
  changed: FactKey[],
  withTitle: boolean,
): string {
  const shown = changed.filter(
    (k) => !['isWorkshop', 'description', 'trickiest', 'audience'].includes(k),
  );
  if (!shown.length) return '';
  if (withTitle && changed.includes('title')) {
    const lines: string[] = [`• ${facts.title}`];
    if (changed.includes('date') && facts.date)
      lines.push(`• ${weekdayDe(facts.date)}, ${dayMonthDe(facts.date)}`);
    const rest = factsLineDm({
      startTime: changed.includes('startTime') ? facts.startTime : undefined,
      endTime: changed.includes('startTime') ? facts.endTime : undefined,
      places: changed.includes('places') ? facts.places : undefined,
      costs: changed.includes('costs') ? facts.costs : undefined,
    });
    if (rest) lines.push(`• ${rest}`);
    return `Ich habe verstanden:\n${lines.join('\n')}`;
  }
  const subset: PostFacts = {};
  for (const k of ['date', 'startTime', 'places', 'costs'] as const) {
    if (
      changed.includes(k) ||
      (k === 'startTime' && changed.includes('endTime'))
    ) {
      (subset as Record<string, unknown>)[k] = facts[k];
      if (k === 'startTime') subset.endTime = facts.endTime;
    }
  }
  const line = factsLineDm(subset);
  const end = (s: string) => (s.endsWith('.') ? s : `${s}.`);
  if (changed.includes('title') && !withTitle)
    return line
      ? end(`Alles klar, ${facts.title} · ${line}`)
      : end(`Alles klar: ${facts.title}`);
  return line ? end(`Alles klar, ${line}`) : '';
}

const join = (...parts: string[]) => parts.filter(Boolean).join('\n');

function askNextOrSummarize(state: DialogState, prefix: string): DialogResult {
  const next = nextQuestion(state);
  if (next === 'type')
    // Never summarize without a type (e.g. a photo sent before the type answer).
    return {
      state: { ...state, step: 'type', expecting: 'type' },
      replies: [join(prefix, TYPE_QUESTION)],
      effects: [],
    };
  if (next === null) {
    return {
      state: { ...state, step: 'review', expecting: null },
      replies: prefix ? [prefix] : [],
      effects: [{ kind: 'summary' }],
    };
  }
  const asked = isRequired(state, next) ? state.asked : [...state.asked, next];
  return {
    state: {
      ...state,
      step: 'collect',
      expecting: next,
      asked: Array.from(new Set(asked)),
    },
    replies: [join(prefix, questionText(state, next))],
    effects: [],
  };
}

/** Repeats the open question, optionally with a prefix. */
function reask(state: DialogState, prefix = ''): DialogResult {
  return {
    state,
    replies: [join(prefix, openQuestion(state) ?? '')],
    effects: [],
  };
}

interface Absorbed {
  state: DialogState;
  changed: FactKey[];
  hints: string[];
  rejected: FactKey[];
}

/** Applies the AI's (validated) facts to the state. */
function absorb(
  state: DialogState,
  interp: Interpretation,
  deps: DialogDeps,
): Absorbed {
  const type = state.type ?? interp.type ?? undefined;
  const v = validateAiFacts(interp.facts, {
    now: deps.now,
    type,
    known: state.facts,
  });
  const { facts, changed } = mergeFacts(state.facts, v.facts);
  const rejected = v.rejected.map((r) => r.key);
  // A rejected optional answer is asked again.
  const asked = state.asked.filter((k) => !rejected.includes(k as FactKey));
  return {
    state: { ...state, facts, asked },
    changed,
    hints: v.rejected.map((r) => REJECT_HINTS[r.reason](r.key)),
    rejected,
  };
}

const typeIntro = (type: PostType, facts: PostFacts) =>
  type === 'projekt'
    ? 'Cool, ein Projekt!'
    : facts.isWorkshop
      ? 'Cool, ein Workshop!'
      : 'Cool, ein Event!';

/**
 * Advances the DM dialog by one interpreted member message or one photo.
 * Pure: storage, Matrix, AI calls and text generation are done by the caller.
 * Commands, submit, Rückfrage answers and confirmations are routed by the
 * caller before this is called.
 */
export function advanceDialog(
  state: DialogState,
  input: DialogInput,
  deps: DialogDeps,
): DialogResult {
  if (input.kind === 'photo') return handlePhoto(state, input.photoId);
  const interp = input.interpretation;
  const intent = interp.intent;
  const awaitingTextChange = !!state.awaitingTextChange;
  if (awaitingTextChange) state = { ...state, awaitingTextChange: false };

  if (state.expecting === 'consent') {
    if (intent === 'answer_consent' && interp.consent) {
      const effects: DialogEffect[] = [
        {
          kind: 'set_consent',
          photoIds: state.pendingConsentPhotoIds,
          consent: CONSENT_FROM_ANSWER[interp.consent],
        },
      ];
      const next = askNextOrSummarize(
        { ...state, pendingConsentPhotoIds: [], expecting: null },
        CONSENT_ECHO[interp.consent],
      );
      return { ...next, effects: [...effects, ...next.effects] };
    }
    if (intent === 'provide_info') {
      const a = absorb(state, interp, deps);
      return reask(
        a.state,
        join(understood(a.state.facts, a.changed, false), ...a.hints),
      );
    }
    return reask(state, NOT_UNDERSTOOD);
  }

  // A changed fact is a fact change, even when the AI files it as a text change.
  if (intent === 'request_text_change' && hasAnyFact(interp)) {
    const r = absorbAndContinue(state, interp, deps);
    if (state.step !== 'review') return r;
    const instruction = interp.instruction?.trim() || '';
    // The facts changed: rewrite the texts with the wish, not only the facts.
    if (r.effects.some((e) => e.kind === 'summary'))
      return instruction
        ? {
            ...r,
            effects: r.effects.map((e) =>
              e.kind === 'summary'
                ? { kind: 'change_request', instruction }
                : e,
            ),
          }
        : r;
    // Nothing changed (e.g. the fact already was so) and nothing rejected:
    // it is a plain text wish.
    if (r.state.expecting === null && !rejectedAny(state, interp, deps))
      return changeRequest(state, instruction, deps);
    return r;
  }
  // The answer to "Was soll anders sein?" is the wish, however the AI filed it.
  if (
    awaitingTextChange &&
    state.step === 'review' &&
    [
      'request_text_change',
      'unclear',
      'note_for_team',
      'provide_info',
      'smalltalk_or_thanks',
    ].includes(intent) &&
    !hasAnyFact(interp)
  )
    return changeRequest(
      state,
      interp.instruction?.trim() || interp.text?.trim() || '',
      deps,
      true,
    );

  switch (intent) {
    case 'smalltalk_or_thanks':
      if (state.step === 'idle')
        return {
          state: { ...state, expecting: null },
          replies: [GREETING(deps.displayName)],
          effects: [],
        };
      if (state.step === 'review')
        return { state, replies: [THANKS_REPLY], effects: [] };
      return reask(state);
    case 'retry':
      if (state.summaryPending)
        return { state, replies: [], effects: [{ kind: 'summary' }] };
      return reask(state);
    case 'note_for_team':
      if (state.step === 'idle') break;
      return {
        state,
        replies: [
          state.step === 'review'
            ? NOTE_STORED_REVIEW
            : join(NOTE_STORED, openQuestion(state) ?? ''),
        ],
        effects: [{ kind: 'note' }],
      };
    case 'request_text_change':
      if (state.step !== 'review') return reask(state, NOT_UNDERSTOOD);
      return changeRequest(state, interp.instruction?.trim() || '', deps);
    case 'confirm_no':
      // The next message is the wish ("die Rechtschreibung", "kürzer").
      if (state.step === 'review' && !state.expecting && !state.summaryPending)
        return {
          state: { ...state, awaitingTextChange: true },
          replies: [REVIEW_NOT_YET],
          effects: [],
        };
      return skipOrDecline(state, intent);
    case 'decline_photo':
    case 'skip_optional':
      return skipOrDecline(state, intent);
    case 'confirm_yes':
      if (state.expecting === 'photo') return reask(state, 'Super!');
      // In review the caller takes "ja" as "abschicken" before this.
      if (state.step === 'review')
        return { state, replies: [CONFIRM_SUBMIT], effects: [] };
      return reask(state, NOT_UNDERSTOOD);
    case 'provide_info':
    case 'choose_type':
    case 'answer_rueckfrage':
      return absorbAndContinue(state, interp, deps);
    default:
      break;
  }
  // In idle the open question is the greeting hint.
  return reask(state, NOT_UNDERSTOOD);
}

/**
 * A text wish in review. Without a wish ("Text ändern") ask what should
 * change; the next message is the wish. `verbatim`: the wish is the member's
 * own message (the caller uses the message text when it is empty).
 */
function changeRequest(
  state: DialogState,
  instruction: string,
  deps: DialogDeps,
  verbatim = false,
): DialogResult {
  if (!instruction && !verbatim)
    return {
      state: { ...state, awaitingTextChange: true },
      replies: [TEXT_CHANGE_QUESTION(deps.postUrl)],
      effects: [],
    };
  return {
    state: { ...state, awaitingTextChange: false },
    replies: [],
    effects: [{ kind: 'change_request', instruction }],
  };
}

function rejectedAny(
  state: DialogState,
  interp: Interpretation,
  deps: DialogDeps,
): boolean {
  return (
    validateAiFacts(interp.facts, {
      now: deps.now,
      type: state.type ?? interp.type ?? undefined,
      known: state.facts,
    }).rejected.length > 0
  );
}

function hasAnyFact(interp: Interpretation): boolean {
  // isWorkshop alone is a tone hint ("sag, dass es ein Workshop ist").
  return Object.entries(interp.facts ?? {}).some(
    ([k, v]) => k !== 'isWorkshop' && v !== null && v !== undefined && v !== '',
  );
}

function skipOrDecline(
  state: DialogState,
  intent: 'decline_photo' | 'skip_optional' | 'confirm_no',
): DialogResult {
  const expecting = state.expecting;
  if (expecting === 'photo' || intent === 'decline_photo') {
    if (state.step === 'idle') return reask(state, NOT_UNDERSTOOD);
    if (state.type === 'projekt' && state.photoCount === 0)
      return { state, replies: [PHOTO_REQUIRED_PROJEKT], effects: [] };
    if (expecting !== 'photo')
      // Declined early: don't ask for a photo later, keep the open question.
      return reask({ ...state, photoDeclined: true }, 'Okay, dann ohne Foto.');
    return askNextOrSummarize(
      { ...state, photoDeclined: true, expecting: null },
      'Kein Problem, dann ohne Foto.',
    );
  }
  if (expecting && expecting !== 'type' && expecting !== 'consent') {
    if (isRequired(state, expecting))
      return reask(state, 'Das brauche ich leider noch.');
    return askNextOrSummarize({ ...state, expecting: null }, '');
  }
  return reask(state, NOT_UNDERSTOOD);
}

function absorbAndContinue(
  state: DialogState,
  interp: Interpretation,
  deps: DialogDeps,
): DialogResult {
  const canChooseType =
    state.step === 'idle' ||
    state.step === 'type' ||
    interp.intent === 'choose_type';
  const type =
    canChooseType && interp.type ? interp.type : (state.type ?? undefined);
  const a = absorb({ ...state, type }, interp, deps);
  let s = a.state;
  const hints = a.hints;

  if (state.step === 'idle' || state.step === 'type') {
    const got = understood(s.facts, a.changed, true);
    if (!type) {
      s = { ...s, step: 'type', expecting: 'type' };
      const prefix = join(got, ...hints);
      return {
        state: s,
        replies: [prefix ? `${prefix}\n\n${TYPE_QUESTION}` : TYPE_QUESTION],
        effects: [],
      };
    }
    const intro =
      state.step === 'idle' && interp.type ? typeIntro(type, s.facts) : '';
    const head = [intro, got].filter(Boolean).join(' ');
    return askNextOrSummarize(
      { ...s, expecting: null },
      join(head ? (got ? `${head}\n` : head) : '', ...hints),
    );
  }

  if (state.step === 'review') {
    const factChanges = a.changed;
    const typeChanged = type !== state.type;
    if (factChanges.length || typeChanged) {
      let got = understood(s.facts, factChanges, false);
      if (!got && factChanges.includes('isWorkshop'))
        got = s.facts.isWorkshop
          ? 'Alles klar, ich schreibe es als Workshop.'
          : 'Alles klar, kein Workshop.';
      // A changed type may need more answers (e.g. a Projekt needs a photo).
      const next = nextQuestion({ ...s, expecting: null });
      if (next !== null)
        return askNextOrSummarize(
          { ...s, expecting: null },
          join(got, ...hints),
        );
      return {
        state: { ...s, step: 'review', expecting: null },
        replies: got || hints.length ? [join(got, ...hints)] : [],
        effects: [{ kind: 'summary' }],
      };
    }
    if (hints.length)
      return { state: s, replies: [join(...hints, REVIEW_KEPT)], effects: [] };
    return reask(s, NOT_UNDERSTOOD);
  }

  // step === 'collect' (consent was handled before)
  const expecting = state.expecting === 'consent' ? null : state.expecting;
  if (
    expecting &&
    expecting !== 'photo' &&
    expecting !== 'type' &&
    !hasFact(s, expecting) &&
    a.changed.length === 0
  ) {
    const hint = hints.length
      ? join(...hints, questionText(s, expecting))
      : (RETRY_HINTS[expecting] ?? questionText(s, expecting));
    return { state: s, replies: [hint], effects: [] };
  }
  const got = understood(s.facts, a.changed, false);
  // An optional question that was interrupted by other facts is asked again.
  const stillOpen = expecting && expecting !== 'type' && !hasFact(s, expecting);
  const asked = stillOpen ? s.asked.filter((k) => k !== expecting) : s.asked;
  return askNextOrSummarize(
    { ...s, asked, expecting: null },
    join(got, ...hints),
  );
}

function handlePhoto(state: DialogState, photoId: number): DialogResult {
  const s: DialogState = {
    ...state,
    photoCount: state.photoCount + 1,
    photoDeclined: false,
    pendingConsentPhotoIds: [...state.pendingConsentPhotoIds, photoId],
    expecting: 'consent',
    step: state.step === 'idle' ? 'collect' : state.step,
    // A photo is no answer to "verwerfen?": the consent answer must not be read as one.
    pendingConfirmation: null,
    pendingNewText: null,
    awaitingTextChange: false,
  };
  if (state.expecting === 'consent') {
    // Several photos in a row: one consent answer covers all of them.
    return { state: s, replies: [], effects: [] };
  }
  return { state: s, replies: [`Danke! ${CONSENT_QUESTION}`], effects: [] };
}
