import {
  APICallError,
  generateText,
  NoObjectGeneratedError,
  NoOutputGeneratedError,
  extractJsonMiddleware,
  Output,
  RetryError,
  TypeValidationError,
  JSONParseError,
  wrapLanguageModel,
  type LanguageModel,
  type LanguageModelMiddleware,
} from 'ai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createDeepSeek } from '@ai-sdk/deepseek';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import {
  injectJsonInstructionIntoMessages,
  isAbortError,
} from '@ai-sdk/provider-utils';
import pRetry from 'p-retry';
import { Agent, fetch as undiciFetch } from 'undici';
import { z } from 'zod';
import {
  addDays,
  candidateSchema,
  CONSENT_ANSWERS,
  dateEn,
  emptyAiFacts,
  fullDateDe,
  INTENTS,
  interpretationSchema,
  localDateOf,
  localTimeOf,
  POST_TYPES,
  timeRangeDe,
  timeRangeEn,
  TIMEZONE,
  weekdayDe,
  weekdayOf,
  weekdayShortDe,
  type AiFacts,
  type CandidateChoice,
  type Intent,
  type Env,
  type InterpretContext,
  type Interpretation,
  type PostFacts,
  type PostType,
} from '@postomat/core';
import type { AiTexts } from '@postomat/templates';

export interface AiLogger {
  warn(msg: string, data?: Record<string, unknown>): void;
}

export type AiErrorKind = 'config' | 'timeout' | 'http' | 'schema' | 'refusal';

/**
 * Typed AI failure. There is no fallback: callers tell the person to try
 * again (DM, thread) or let the job retry (worker).
 */
export class AiError extends Error {
  readonly kind: AiErrorKind;
  /** HTTP status of the provider response, if any. */
  readonly status?: number;
  constructor(
    kind: AiErrorKind,
    message: string,
    options?: ErrorOptions & { status?: number },
  ) {
    super(message, options);
    this.name = 'AiError';
    this.kind = kind;
    this.status = options?.status;
  }
}

export const isAiError = (e: unknown): e is AiError =>
  e instanceof AiError ||
  (e instanceof Error && e.name === 'AiError' && 'kind' in e);

export interface AiStatus {
  lastError: string | null;
  lastErrorAt: string | null;
  lastOkAt: string | null;
}

export interface InterpretInput {
  text: string;
  context: InterpretContext;
  now: Date;
}

export interface CandidateInput {
  text: string;
  /** Only titles, dates and times – no IDs, no names. */
  candidates: Array<{ title: string; date: string; time: string }>;
}

export interface WriteTextsInput {
  type: PostType;
  facts: PostFacts;
  instruction?: string;
  previous?: AiTexts;
}

/**
 * What Postomat asks an LLM. Every method either returns a schema-validated
 * result or throws an `AiError`; it never returns null.
 */
export interface AiService {
  /** Interprets one chat message from a member (intent + facts). */
  interpret(input: InterpretInput): Promise<Interpretation>;
  /** Interprets the Medienteam's reply to the Meetup candidate question. */
  interpretCandidateReply(input: CandidateInput): Promise<CandidateChoice>;
  /** Writes the free channel body texts (DE + EN) following the style guide. */
  writeTexts(input: WriteTextsInput): Promise<AiTexts>;
  /** One tiny structured call; throws when the endpoint is not usable. */
  probe(): Promise<void>;
  status(): AiStatus;
}

// ---------------------------------------------------------------- schemas
// Interpretation and candidate schemas live in @postomat/core (the contract
// shared with the dialog). No maxLength in the schemas: OpenAI's strict
// structured outputs reject it. Text lengths are checked after parsing
// (`TEXT_LIMITS`), so a runaway answer never reaches the drafts.

const textsSchema = z.object({
  hookDe: z
    .string()
    .describe(
      'Instagram-Hook auf Deutsch: eine Frage oder ein Ausruf, mit einem Emoji',
    ),
  bodyDe: z
    .string()
    .describe('2–3 kurze deutsche Sätze, Leser mit "du"/"ihr" ansprechen'),
  titleEn: z.string().describe('English title'),
  bodyEn: z.string().describe('2–3 short English sentences'),
  shortEn: z
    .string()
    .describe('One English sentence summary incl. date/time if any'),
  costsEn: z
    .string()
    .nullable()
    .describe('The cost note in English, e.g. "€5 for material" or "free"'),
});

// ---------------------------------------------------------------- prompts

const STYLE = `Du schreibst für den Attraktor e.V., einen Makerspace in Hamburg-Altona.
Regeln: Leser immer mit "du"/"ihr" ansprechen. Kurz, freundlich, konkret. Keine erfundenen Fakten:
nutze nur die gegebenen Angaben. Keine Personennamen. Englische Texte sind natürliche Kurzfassungen.`;

const INTERPRET_RULES = `Du bist der Dialog-Assistent von Postomat. Ein Mitglied des Attraktor e.V. (Makerspace in Hamburg) schreibt dir im Chat, um ein Event (einen Termin im Attraktor) oder ein Projekt (etwas, das es gebaut hat) für Website, Wiki, Meetup und Social Media einzureichen.
Deine Aufgabe: genau EINE Nachricht verstehen und strukturiert zurückgeben. Du antwortest dem Mitglied nicht selbst.

Intents:
- provide_info: Die Nachricht nennt oder korrigiert Angaben (auch als Antwort auf die gestellte Frage).
- choose_type: Wählt Event (1, 1️⃣, "Event", "ein Workshop", "Termin") oder Projekt (2, 2️⃣, "hab was gebaut"); setze type.
- answer_consent: Antwort auf die Foto-Einwilligungsfrage; setze consent:
  alle_einverstanden = 1 / 1️⃣ / Personen drauf und alle haben zugestimmt;
  nicht_gefragt = 2 / 2️⃣ / Personen drauf, aber nicht gefragt oder unklar;
  keine_personen = 3 / 3️⃣ / keine Personen erkennbar.
  Ist die Antwort mehrdeutig, nutze intent unclear.
- decline_photo: Hat kein Foto oder will keins schicken ("nö", "hab keins", "ohne Foto").
- skip_optional: Will die gestellte (optionale) Frage überspringen ("weiter", "-", "egal", "weiß ich noch nicht").
- confirm_submit: Will die gezeigte Zusammenfassung ans Medienteam schicken ("abschicken", "passt, schick's ab"; "ja" nur, wenn erwartet = submit). Nie bei Kritik oder einem Änderungswunsch ("schreib alles neu").
- confirm_yes / confirm_no: Ja/Nein auf eine offene Bestätigungsfrage (pendingConfirmation) oder eine Ja/Nein-Frage. Ist eine Bestätigungsfrage offen, ist jede Zustimmung confirm_yes ("jo", "weg damit", "klar, lösch es").
- request_text_change: Will nur die Formulierung der Texte geändert haben (Ton, Länge, etwas erwähnen) oder kritisiert sie ("klingt komisch", "Rechtschreibfehler", "schreib alles neu", auch auf Englisch); instruction = was geändert werden soll. Ist erwartet = text_change, ist die Nachricht der Änderungswunsch. Ändert die Nachricht eine Angabe (Titel, Datum, Uhrzeit, Plätze, Kosten, Zielgruppe, Beschreibung), ist das provide_info mit den neuen facts.
- note_for_team: Ein Hinweis fürs Medienteam, der keine Angabe ist; text = der Hinweis.
- answer_rueckfrage: Antwort auf die offene Rückfrage des Medienteams (openRueckfrage). Enthält sie Angaben, trage sie zusätzlich in facts ein.
- smalltalk_or_thanks: Begrüßung, Dank, Smalltalk.
- cmd_help (Hilfe), cmd_status (eigene Beiträge/Status), cmd_new (neuen Beitrag beginnen), cmd_cancel (Entwurf verwerfen/abbrechen) – in jeder Formulierung.
  cmd_new auch, wenn schon Angaben bekannt sind und die Nachricht einen ANDEREN Beitrag beschreibt ("Ich möchte einen Beitrag über …" zu einem anderen Thema als dem bekannten Titel).
- retry: Will etwas, das eben nicht geklappt hat, noch einmal versuchen ("nochmal").
- unclear: Nichts davon passt sicher.

Angaben (facts): Fülle nur Felder, die DIESE Nachricht nennt oder korrigiert, alle anderen = null. Erfinde nichts.
- linkInhalt ist, was auf den verlinkten Seiten steht. Angaben daraus (Datum, Uhrzeit, Ort, Thema) darfst du übernehmen, wenn sie zum Beitrag der Nachricht passen. Ein Datum in der Vergangenheit lässt du weg.
- Relative Angaben ("nächsten Freitag", "den Freitag danach", "morgen") rechnest du vom angegebenen Jetzt und den bekannten Angaben aus. "Den Freitag danach" = eine Woche nach dem bekannten Datum.
- Uhrzeiten als HH:MM ("18 Uhr" → 18:00, "18–21 Uhr" → startTime 18:00, endTime 21:00).
- costs kurz auf Deutsch: "5 € fürs Material" → "5 € Material"; "umsonst"/"gratis"/"nein" auf die Kostenfrage → "kostenlos".
- places: "max. 8 Leute" → 8.
- title: kurzer Titel ohne Datum. description: 1–2 Sätze mit "du" – nur, wenn die Nachricht beschreibt, worum es geht, oder die Beschreibungsfrage beantwortet.
- description und trickiest mit den Worten des Mitglieds: Tippfehler korrigieren, nichts dazudichten.
- Antwortet die Nachricht direkt auf die gestellte Frage (expecting), ordne sie diesem Feld zu.
type: "event" oder "projekt", wenn die Nachricht es erkennen lässt, sonst null.
Nutze instruction und text nur für die genannten Intents, sonst null.`;

const CANDIDATE_RULES = `Das Medienteam wurde gefragt, welches von mehreren Meetup-Events zu einem Beitrag gehört ("antworte mit der Zahl oder „nein“").
Lies die Antwort und gib zurück:
- choice = Nummer (1-basiert) des gemeinten Events ("2", "2️⃣", "das zweite", "das mit Löten");
- choice = "none", wenn keins passt ("nein", "keins davon");
- choice = "unrelated", wenn die Antwort nichts mit der Frage zu tun hat (z. B. ein Änderungswunsch zum Beitrag).`;

// ------------------------------------------------- compact prompts (small models)
// Layout for prompt caching: the static rules and the calendar (changes once a
// day) are the system prompt, so a local server keeps them cached; only the
// short context and the message are new per call. Fields are optional, so the
// model writes only what the message says instead of a dozen nulls.

const COMPACT_INTERPRET_RULES = `Du liest EINE Chat-Nachricht an Postomat, den Bot des Attraktor e.V. (Makerspace in Hamburg). Mitglieder reichen damit ein Event (Termin im Attraktor) oder ein Projekt (etwas Gebautes) ein. Antworte nur mit JSON. Lass jedes Feld weg, das die Nachricht nicht nennt; wiederhole keine bekannten Angaben.

intent: genau einer aus "Mögliche intents". Eine Zahl oder ein Emoji (1, 1️⃣) beantwortet die letzte Frage des Bots.

Bedeutung der intents:
provide_info: nennt oder korrigiert Angaben, auch als Antwort auf die Frage
choose_type: wählt Event (1, "Event", "Workshop", "Termin") oder Projekt (2, "hab was gebaut"); setze type
answer_consent: Antwort auf die Frage, ob Personen auf dem Foto sind; setze consent: alle_einverstanden (1, alle haben zugestimmt), nicht_gefragt (2, Leute drauf, nicht gefragt), keine_personen (3, niemand drauf)
decline_photo: hat kein Foto oder will keins schicken
skip_optional: überspringt die Frage ("weiter", "-", "egal", "weiß ich noch nicht")
confirm_submit: will abschicken ("abschicken", "passt, schick's ab")
confirm_yes, confirm_no: Ja oder Nein auf die offene Bestätigung
request_text_change: will die Formulierung der Texte ändern oder kritisiert sie ("zu lang", "klingt komisch", "Rechtschreibfehler", "schreib alles neu", auch auf Englisch); setze instruction. Bei Erwartet: text_change ist die Nachricht der Änderungswunsch
note_for_team: Hinweis fürs Medienteam, keine Angabe; setze text
answer_rueckfrage: Antwort auf die offene Rückfrage des Medienteams
smalltalk_or_thanks: Gruß, Dank, Smalltalk
cmd_help: fragt, was du kannst
cmd_status: will die eigenen Beiträge sehen
cmd_new: will einen neuen Beitrag anfangen, auch wenn die Nachricht einen anderen Beitrag beschreibt als den mit "Bekannt"
cmd_cancel: will den Entwurf verwerfen
retry: "nochmal"
unclear: nichts passt sicher

Angaben, nur was DIESE Nachricht nennt, nichts erfinden, nichts dazudichten:
title: kurzer Titel ohne Datum
description: 1–2 Sätze, worum es geht, mit den Worten des Mitglieds
date: YYYY-MM-DD, im Kalender nachsehen. "den Freitag danach" = 7 Tage nach dem bekannten Datum
startTime, endTime: HH:MM ("18 Uhr" = 18:00; "18–21 Uhr" = 18:00 und 21:00)
places: Zahl ("max. 8 Leute" = 8)
costs: kurz, z. B. "5 € Material"; "umsonst", "gratis" = "kostenlos"
audience: Zielgruppe
trickiest: beim Projekt das Kniffligste, mit den Worten des Mitglieds (Tippfehler korrigieren, nichts ergänzen)
isWorkshop: true, wenn Teilnehmende etwas lernen oder selbst machen
type: event oder projekt, wenn erkennbar
Link-Inhalt: steht auf der verlinkten Seite. Angaben daraus (Datum, Uhrzeit, Ort, Thema) darfst du übernehmen, wenn sie zum Beitrag passen; ein Datum in der Vergangenheit lässt du weg

Beispiele (Felder immer in dieser Reihenfolge):
Nachricht: Ich mache am 12.03.2027 von 18 bis 21 Uhr einen Arduino-Workshop, max. 6 Leute, 10 € Material
{"intent":"provide_info","type":"event","title":"Arduino-Workshop","date":"2027-03-12","startTime":"18:00","endTime":"21:00","places":6,"costs":"10 € Material","isWorkshop":true}
Nachricht: Ich habe einen Roboterarm gebaut, der Kaffee einschenkt
{"intent":"provide_info","type":"projekt","title":"Roboterarm","description":"Ein selbstgebauter Roboterarm, der Kaffee einschenkt."}
Erwartet: places. Nachricht: weiß ich noch nicht
{"intent":"skip_optional"}
Erwartet: consent. Nachricht: 2
{"intent":"answer_consent","consent":"nicht_gefragt"}
Erwartet: submit. Nachricht: Klingt hölzern und hat Tippfehler
{"intent":"request_text_change","instruction":"flüssiger formulieren, Tippfehler korrigieren"}
Erwartet: text_change. Nachricht: Schreib alles neu
{"intent":"request_text_change","instruction":"alles neu schreiben"}
Erwartet: submit. Bekannt: title: Lötkurs. Nachricht: Ich möchte einen Beitrag über unseren Stand auf dem Sommerfest machen
{"intent":"cmd_new"}`;

const COMPACT_TEXT_RULES = `${STYLE}
Schreibe aus den Angaben die Texte für Instagram, Website und Meetup. Antworte nur mit JSON.
- Nur reiner Text: kein Markdown, keine Sternchen.
- Fehlt eine Angabe (Datum, Uhrzeit, Kosten), lass sie weg. Keine Platzhalter, nichts in eckigen Klammern, nichts erfinden.
- Deutsch immer mit "du"/"ihr", nie "Sie". Kurze, einfache, fehlerfreie Sätze.
- Ein Projekt hat ein Mitglied gebaut: kein Termin, keine Kosten. Erzähl, was es ist und was das Kniffligste daran war.
hookDe: ein kurzer deutscher Satz (Frage oder Ausruf) mit einem Emoji
bodyDe: 2–3 kurze deutsche Sätze
titleEn: kurzer englischer Titel
bodyEn: bodyDe auf Englisch
shortEn: ein englischer Satz; bei Events mit Datum und Uhrzeit
costsEn: die Kosten auf Englisch, z. B. "€5 for material" oder "free"
Gibt es einen Änderungswunsch, setze ihn um und ändere die vorherigen Texte nur so weit, wie er es verlangt. Hinweise, die das Mitglied dort selbst nennt, darfst du übernehmen.

Beispiele:
Typ: event
Titel: Nähmaschinen-Einführung
Beschreibung: Wir zeigen dir, wie du die Nähmaschinen im Attraktor einfädelst und sicher benutzt.
Datum: Mittwoch, 13.01.2027 (Wednesday, 13 Jan)
Uhrzeit: 19 Uhr (7pm)
Plätze: 6
Kosten: kostenlos
{"hookDe":"Nähen lernen im Attraktor? 🧵","bodyDe":"Bei der Nähmaschinen-Einführung zeigen wir dir, wie du unsere Maschinen einfädelst und sicher benutzt. Es gibt nur 6 Plätze, also meld dich schnell an!","titleEn":"Sewing Machine Introduction","bodyEn":"At the sewing machine introduction we show you how to thread and safely use our machines. There are only 6 spots, so sign up quickly!","shortEn":"Sewing machine introduction on Wednesday, 13 Jan, at 7pm.","costsEn":"free"}
Typ: projekt
Titel: Wetterstation
Beschreibung: Eine Wetterstation auf dem Balkon, die Temperatur und Wind misst und die Werte ins WLAN schickt.
Das Kniffligste: Das Gehäuse wasserdicht zu bekommen
{"hookDe":"Wie wird das Wetter morgen? 🌦️","bodyDe":"Diese Wetterstation auf dem Balkon misst Temperatur und Wind und schickt die Werte ins WLAN. Am kniffligsten war es, das Gehäuse wasserdicht zu bekommen.","titleEn":"Weather Station","bodyEn":"This weather station on the balcony measures temperature and wind and sends the readings over WiFi. The trickiest part was making the case waterproof.","shortEn":"A balcony weather station that measures temperature and wind and sends the data over WiFi."}`;

/** Answers that fit any question. */
const ANYTIME: Intent[] = [
  'provide_info',
  'note_for_team',
  'smalltalk_or_thanks',
  'cmd_help',
  'cmd_status',
  'cmd_new',
  'cmd_cancel',
  'unclear',
];
/** What else fits the open question (questionnaire style). */
const FITTING: Record<string, Intent[]> = {
  confirmation: ['confirm_yes', 'confirm_no'],
  consent: ['answer_consent'],
  type: ['choose_type'],
  submit: [
    'confirm_submit',
    'confirm_yes',
    'confirm_no',
    'request_text_change',
  ],
  // After "nein" to the summary: the message is the wish, never a submit.
  text_change: ['request_text_change'],
  retry: ['retry'],
  photo: ['decline_photo', 'skip_optional'],
  none: ['choose_type'],
  fact: ['skip_optional'],
};

/**
 * Compact mode: the intents that fit the open question. The JSON grammar of
 * a local server then rules out the rest, so a small model cannot read "1"
 * as "Event" while the consent question is open.
 */
export function allowedIntents(c: InterpretContext): Intent[] {
  const key =
    c.expecting === null
      ? 'none'
      : c.expecting in FITTING
        ? c.expecting
        : 'fact';
  const allowed = new Set<Intent>([...FITTING[key], ...ANYTIME]);
  if (c.openRueckfrage) allowed.add('answer_rueckfrage');
  return INTENTS.filter((i) => allowed.has(i));
}

// Patterns and per-intent shapes become part of the JSON grammar on a local
// server, so the model cannot write "?" as a time or an instruction outside a
// text change. Patterns use [0-9]: llama.cpp's schema converter has no \d.
const compactFacts = {
  type: z.enum(POST_TYPES).optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  date: z
    .string()
    .regex(/^20[0-9]{2}-[01][0-9]-[0-3][0-9]$/)
    .optional(),
  startTime: z
    .string()
    .regex(/^[0-2][0-9]:[0-5][0-9]$/)
    .optional(),
  endTime: z
    .string()
    .regex(/^[0-2][0-9]:[0-5][0-9]$/)
    .optional(),
  places: z.number().int().optional(),
  costs: z.string().optional(),
  audience: z.string().optional(),
  trickiest: z.string().optional(),
  isWorkshop: z.boolean().optional(),
};

/** One JSON shape per allowed intent; only the fields that intent uses. */
function compactInterpretationSchema(allowed: Intent[]) {
  const variants = allowed.map((intent) => {
    const tag = { intent: z.literal(intent) };
    switch (intent) {
      case 'provide_info':
      case 'choose_type':
      case 'answer_rueckfrage':
        return z.object({ ...tag, ...compactFacts });
      case 'request_text_change':
        return z.object({ ...tag, instruction: z.string(), ...compactFacts });
      case 'answer_consent':
        return z.object({ ...tag, consent: z.enum(CONSENT_ANSWERS) });
      case 'note_for_team':
        return z.object({ ...tag, text: z.string() });
      default:
        return z.object(tag);
    }
  });
  return z.discriminatedUnion(
    'intent',
    variants as unknown as [(typeof variants)[0], ...typeof variants],
  );
}
type CompactInterpretation = Partial<
  Record<
    keyof typeof compactFacts | 'consent' | 'instruction' | 'text',
    unknown
  >
> & { intent: Intent };

/** costsEn only when there are costs: a small model fills every field it gets. */
function compactTextsSchema(withCosts: boolean) {
  const base = z.object({
    hookDe: z.string(),
    bodyDe: z.string(),
    titleEn: z.string(),
    bodyEn: z.string(),
    shortEn: z.string(),
  });
  return withCosts ? base.extend({ costsEn: z.string() }) : base;
}

/** A value with no letter or digit ("?", "-", "") is no value. */
const meaningful = (v: unknown) =>
  typeof v !== 'string' || /[\p{L}\p{N}]/u.test(v);

function fromCompact(r: CompactInterpretation): Interpretation {
  const facts = emptyAiFacts();
  for (const k of Object.keys(facts) as Array<keyof AiFacts>) {
    const v = r[k];
    if (v !== undefined && meaningful(v))
      (facts as Record<string, unknown>)[k] = v;
  }
  const str = (v: unknown) =>
    typeof v === 'string' && meaningful(v) ? v : null;
  return {
    intent: r.intent,
    type: (r.type as Interpretation['type']) ?? null,
    consent: (r.consent as Interpretation['consent']) ?? null,
    facts,
    instruction: str(r.instruction),
    text: str(r.text),
  };
}

/** Week rows from this week's Monday, five weeks. Stable for a whole day. */
function compactCalendar(now: Date): string {
  const today = localDateOf(now);
  const monday = addDays(today, -((weekdayOf(today) + 6) % 7));
  const rows = Array.from({ length: 5 }, (_, w) =>
    Array.from({ length: 7 }, (_, i) => {
      const d = addDays(monday, w * 7 + i);
      return `${weekdayShortDe(d)} ${d}${d === today ? ' (heute)' : ''}`;
    }).join(', '),
  );
  return `Heute ist ${weekdayDe(today)}, ${today}. Kalender:\n${rows.join('\n')}`;
}

const factLines = (facts: object): string[] =>
  Object.entries(facts)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) =>
      k === 'date' && typeof v === 'string'
        ? `${k}: ${v} (${weekdayDe(v)})`
        : `${k}: ${String(v)}`,
    );

function compactInterpretPrompt(
  text: string,
  context: InterpretContext,
): string {
  const c = context;
  return [
    c.question ? `Letzte Frage des Bots: ${c.question}` : null,
    c.expecting ? `Erwartet: ${c.expecting}` : null,
    c.type ? `Typ: ${c.type}` : null,
    ...factLines(c.facts).map((l) => `Bekannt: ${l}`),
    c.hasPhoto ? 'Foto: vorhanden' : null,
    c.pendingConfirmation
      ? `Offene Bestätigung: ${c.pendingConfirmation}`
      : null,
    c.openRueckfrage ? `Offene Rückfrage: ${c.openRueckfrage}` : null,
    c.linkInfo ? `Link-Inhalt:\n${c.linkInfo}` : null,
    `Mögliche intents: ${allowedIntents(c).join(', ')}`,
    `Nachricht: ${text}`,
  ]
    .filter((l) => l !== null)
    .join('\n');
}

/**
 * Facts as the reader sees them, with dates and times already written out in
 * German and English, so a small model copies them instead of converting.
 */
function textFactLines(facts: PostFacts): string[] {
  const f = facts;
  const time = f.startTime
    ? `${timeRangeDe(f.startTime, f.endTime)} (${timeRangeEn(f.startTime, f.endTime)})`
    : undefined;
  const rows: Array<[string, unknown]> = [
    ['Titel', f.title],
    ['Beschreibung', f.description],
    [
      'Datum',
      f.date &&
        `${weekdayDe(f.date)}, ${fullDateDe(f.date)} (${dateEn(f.date)})`,
    ],
    ['Uhrzeit', time],
    ['Ort', f.location],
    ['Plätze', f.places],
    ['Kosten', f.costs],
    ['Zielgruppe', f.audience],
    ['Workshop', f.isWorkshop ? 'ja' : undefined],
    ['Das Kniffligste', f.trickiest],
  ];
  return rows
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}: ${String(v)}`);
}

function compactTextsPrompt(input: WriteTextsInput): string {
  const prev = input.previous;
  return [
    `Typ: ${input.type}`,
    ...textFactLines(input.facts),
    ...(prev
      ? [
          'Vorherige Texte:',
          JSON.stringify({
            hookDe: prev.hookDe,
            bodyDe: prev.bodyDe,
            titleEn: prev.titleEn,
            bodyEn: prev.bodyEn,
            shortEn: prev.shortEn,
            ...(prev.costsEn ? { costsEn: prev.costsEn } : {}),
          }),
        ]
      : []),
    input.instruction ? `Änderungswunsch: ${input.instruction}` : null,
  ]
    .filter((l) => l !== null)
    .join('\n');
}

function nowLine(now: Date): string {
  const date = localDateOf(now);
  // A small calendar, so the model looks dates up instead of computing them.
  const days = Array.from({ length: 21 }, (_, i) => {
    const d = addDays(date, i);
    return `${weekdayDe(d)} ${d}`;
  });
  return `Jetzt: ${weekdayDe(date)}, ${date}, ${localTimeOf(now)} Uhr (Zeitzone ${TIMEZONE}).
Kalender ab heute: ${days.join(', ')}.
Datumsangaben immer als YYYY-MM-DD, Uhrzeiten immer als HH:MM.`;
}

// ---------------------------------------------------------------- errors

/** Maps AI SDK errors to the typed `AiError` kinds. */
function classify(e: unknown): AiError {
  if (isAiError(e)) return e;
  const err = e instanceof Error ? e : new Error(String(e));
  const inner =
    RetryError.isInstance(e) && e.lastError instanceof Error
      ? e.lastError
      : err;
  if (inner.name === 'TimeoutError' || isAbortError(inner as unknown))
    return new AiError('timeout', 'AI request timed out', { cause: e });
  if (
    NoObjectGeneratedError.isInstance(inner) ||
    NoOutputGeneratedError.isInstance(inner) ||
    TypeValidationError.isInstance(inner) ||
    JSONParseError.isInstance(inner)
  )
    return new AiError('schema', 'AI output did not match the schema', {
      cause: e,
    });
  if (APICallError.isInstance(inner))
    return new AiError(
      'http',
      `AI endpoint returned ${inner.statusCode ?? 'an error'}`,
      { cause: e, status: inner.statusCode },
    );
  return new AiError('http', `AI request failed: ${inner.message}`, {
    cause: e,
  });
}

/** Longest accepted value per text field (characters). */
const TEXT_LIMITS: Record<string, number> = {
  hookDe: 300,
  bodyDe: 2000,
  titleEn: 200,
  bodyEn: 2000,
  shortEn: 500,
  costsEn: 200,
};

function checkTextLimits(texts: Record<string, unknown>): void {
  for (const [key, max] of Object.entries(TEXT_LIMITS)) {
    const v = texts[key];
    if (typeof v === 'string' && v.length > max)
      throw new AiError('schema', `AI texts: ${key} longer than ${max} chars`);
  }
}

/**
 * "[Datum]", "{date}", "TBD", "XX:XX": a model that fills a gap with a
 * placeholder instead of leaving it out. Fails the call, so it is tried once
 * more.
 */
const PLACEHOLDER = /\[[^\]]*\]|\{[^}]*\}|\b(?:TBD|TBA)\b|\bXX\b/i;

function checkNoPlaceholders(texts: Record<string, unknown>): void {
  for (const [key, v] of Object.entries(texts))
    if (typeof v === 'string' && PLACEHOLDER.test(v))
      throw new AiError('schema', `AI texts: placeholder in ${key}`);
}

/**
 * The channels show plain text: drops Markdown emphasis (**x**, *x*, __x__)
 * but keeps a gender star (Teilnehmer*innen).
 */
export function plainText(v: string): string {
  return v
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(
      /(?<![\p{L}\p{N}*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![\p{L}\p{N}*])/gu,
      '$1',
    )
    .trim();
}

// ---------------------------------------------------------------- service

/** Names of the structured outputs (sent to the provider as schema name). */
export type OutputName = 'interpretation' | 'candidate' | 'texts';

/** A schema re-try needs at least this much of the deadline left (ms). */
const MIN_RETRY_MS = 1000;

export function createAiService(
  model: LanguageModel,
  opts: {
    timeoutMs: number;
    /** AI SDK reasoning level; undefined = provider default. */
    reasoning?: Env['AI_REASONING'];
    /** Prompt layout; `compact` for small local models (see AI_PROMPT_STYLE). */
    style?: Env['AI_PROMPT_STYLE'];
    /** Sampling temperature for reading messages; undefined = provider default. */
    temperature?: number;
    /** Sampling temperature for the channel texts; undefined = provider default. */
    textTemperature?: number;
    logger?: AiLogger;
  },
): AiService {
  const compact = opts.style === 'compact';
  const log = opts.logger ?? { warn: (m, d) => console.warn(m, d ?? '') };
  const status: AiStatus = {
    lastError: null,
    lastErrorAt: null,
    lastOkAt: null,
  };

  async function run<T>(
    what: string,
    output: { name: OutputName; schema: z.ZodType<T> },
    system: string,
    prompt: string,
    runOpts: {
      schemaRetry?: boolean;
      /** Extra checks on the parsed output; throw an AiError('schema') to fail. */
      check?: (value: T) => void;
    } = {},
  ): Promise<T> {
    // The AI SDK validates the output against the schema (NoObjectGeneratedError
    // otherwise), retries retryable HTTP errors and enforces the timeout. Both
    // tries share one deadline, so a call never takes much more than timeoutMs.
    const deadline = Date.now() + opts.timeoutMs;
    const temperature =
      output.name === 'texts' ? opts.textTemperature : opts.temperature;
    const once = async (): Promise<T> => {
      const res = await generateText({
        model,
        system,
        prompt,
        // The name lets providers (and the test doubles) tell the calls apart.
        output: Output.object(output),
        timeout: Math.max(deadline - Date.now(), 1),
        maxRetries: 1,
        // No maxOutputTokens: reasoning tokens count against it, and the
        // limits differ per model. The timeout bounds a runaway answer.
        ...(opts.reasoning ? { reasoning: opts.reasoning } : {}),
        ...(temperature !== undefined ? { temperature } : {}),
      });
      if (res.finishReason === 'content-filter')
        throw new AiError('refusal', 'AI provider refused the request');
      const value = res.output as T;
      runOpts.check?.(value);
      return value;
    };
    try {
      let result: T;
      try {
        result = await once();
      } catch (e) {
        // The SDK does not retry invalid output: one more try on a schema miss,
        // if there is time left.
        if (
          runOpts.schemaRetry === false ||
          classify(e).kind !== 'schema' ||
          deadline - Date.now() < Math.min(MIN_RETRY_MS, opts.timeoutMs / 4)
        )
          throw e;
        result = await once();
      }
      status.lastOkAt = new Date().toISOString();
      return result;
    } catch (e) {
      const err = classify(e);
      status.lastError = `${what}: ${err.kind}`;
      status.lastErrorAt = new Date().toISOString();
      // Never log the message content.
      log.warn(`AI ${what} failed`, { kind: err.kind, error: err.message });
      throw err;
    }
  }

  return {
    async interpret({ text, context, now }) {
      // Only the message, known facts and dialog context – no Matrix IDs, no names.
      if (compact)
        return fromCompact(
          await run(
            'interpret',
            {
              name: 'interpretation',
              schema: compactInterpretationSchema(
                allowedIntents(context),
              ) as z.ZodType<CompactInterpretation>,
            },
            `${COMPACT_INTERPRET_RULES}\n\n${compactCalendar(now)}`,
            compactInterpretPrompt(text, context),
          ),
        );
      return run(
        'interpret',
        { name: 'interpretation', schema: interpretationSchema },
        `${INTERPRET_RULES}\n${nowLine(now)}`,
        JSON.stringify({
          kontext: {
            erwartet: context.expecting,
            letzteFrage: context.question ?? null,
            typ: context.type,
            bekannteAngaben: context.facts,
            fotoVorhanden: context.hasPhoto,
            offeneRueckfrage: context.openRueckfrage,
            pendingConfirmation: context.pendingConfirmation,
            linkInhalt: context.linkInfo ?? null,
          },
          nachricht: text,
        }),
      );
    },
    async interpretCandidateReply({ text, candidates }) {
      if (compact) {
        // A closed list instead of "number or word": only real numbers exist.
        const options: [string, ...string[]] = [
          'none',
          'unrelated',
          ...candidates.map((_, i) => String(i + 1)),
        ];
        const r = await run(
          'candidate',
          {
            name: 'candidate',
            schema: z.object({ choice: z.enum(options) }),
          },
          CANDIDATE_RULES,
          [
            ...candidates.map(
              (c, i) => `${i + 1}: ${c.title}, ${c.date}, ${c.time}`,
            ),
            `Antwort: ${text}`,
          ].join('\n'),
        );
        const n = Number(r.choice);
        return Number.isInteger(n)
          ? { choice: n }
          : { choice: r.choice as 'none' | 'unrelated' };
      }
      const r = await run(
        'candidate',
        { name: 'candidate', schema: candidateSchema },
        CANDIDATE_RULES,
        JSON.stringify({
          kandidaten: candidates.map((c, i) => ({ nummer: i + 1, ...c })),
          antwort: text,
        }),
      );
      if (typeof r.choice === 'number') {
        // Out-of-range numbers are not a valid pick.
        if (r.choice < 1 || r.choice > candidates.length)
          return { choice: 'unrelated' };
        return { choice: r.choice };
      }
      return { choice: r.choice };
    },
    async writeTexts({ type, facts, instruction, previous }) {
      const check = (v: Record<string, unknown>) => {
        checkTextLimits(v);
        checkNoPlaceholders(v);
      };
      const r = compact
        ? await run(
            'texts',
            { name: 'texts', schema: compactTextsSchema(!!facts.costs) },
            COMPACT_TEXT_RULES,
            compactTextsPrompt({ type, facts, instruction, previous }),
            { check },
          )
        : await run(
            'texts',
            { name: 'texts', schema: textsSchema },
            `${STYLE}\nSchreibe Texte für Instagram, Website und Meetup nach dem Attraktor-Stil.
Gibt es einen aenderungswunsch, setze ihn um; Hinweise, die das Mitglied dort selbst nennt (z. B. „Lötkolben sind da“), darfst du übernehmen.
Gibt es vorherigeTexte, ändere sie nur so weit, wie der Wunsch es verlangt.`,
            JSON.stringify({
              typ: type,
              angaben: facts,
              vorherigeTexte: previous ?? null,
              aenderungswunsch: instruction ?? null,
            }),
            { check },
          );
      const t = (v: unknown) => (typeof v === 'string' ? plainText(v) : '');
      const costsEn = facts.costs
        ? t((r as { costsEn?: unknown }).costsEn)
        : '';
      const texts: AiTexts = {
        hookDe: t(r.hookDe),
        bodyDe: t(r.bodyDe),
        titleEn: t(r.titleEn),
        bodyEn: t(r.bodyEn),
        shortEn: t(r.shortEn),
        ...(costsEn ? { costsEn } : {}),
      };
      if (!texts.hookDe || !texts.bodyDe || !texts.bodyEn || !texts.titleEn)
        throw new AiError('schema', 'AI returned empty texts');
      if (!texts.shortEn) texts.shortEn = texts.bodyEn;
      return texts;
    },
    async probe() {
      if (compact) {
        await run(
          'probe',
          {
            name: 'interpretation',
            schema: compactInterpretationSchema(INTENTS.slice()),
          },
          `${COMPACT_INTERPRET_RULES}\n\n${compactCalendar(new Date())}`,
          compactInterpretPrompt('Hallo', {
            expecting: null,
            type: null,
            facts: {},
            hasPhoto: false,
            openRueckfrage: null,
            pendingConfirmation: null,
          }),
          { schemaRetry: false },
        );
        return;
      }
      await run(
        'probe',
        { name: 'interpretation', schema: interpretationSchema },
        `${INTERPRET_RULES}\n${nowLine(new Date())}`,
        JSON.stringify({
          probe: true,
          kontext: { erwartet: null, bekannteAngaben: {} },
          nachricht: 'Hallo',
        }),
        // waitForAi retries the whole probe; no extra request per attempt.
        { schemaRetry: false },
      );
    },
    status: () => ({ ...status }),
  };
}

/** Throws an `AiError('config')` naming the missing variables. */
export function requireAiConfig(env: Env): {
  provider: Env['AI_PROVIDER'];
  model: string;
} {
  const missing = [
    env.AI_PROVIDER === 'openai-compatible' &&
      !env.AI_BASE_URL &&
      'AI_BASE_URL',
    !env.AI_MODEL && 'AI_MODEL',
    env.AI_PROVIDER !== 'openai-compatible' && !env.AI_API_KEY && 'AI_API_KEY',
  ].filter(Boolean);
  if (missing.length)
    throw new AiError(
      'config',
      `AI configuration missing: ${missing.join(', ')} (AI_PROVIDER=${env.AI_PROVIDER}, see .env.example).`,
    );
  return { provider: env.AI_PROVIDER, model: env.AI_MODEL! };
}

/**
 * JSON mode for OpenAI-compatible endpoints without `json_schema`: the
 * provider sends `response_format: json_object`, so the schema goes into the
 * prompt (the AI SDK helper the provider packages use for the same case).
 */
const jsonModeMiddleware: LanguageModelMiddleware = {
  specificationVersion: 'v4',
  transformParams: async ({ params }) =>
    params.responseFormat?.type === 'json'
      ? {
          ...params,
          prompt: injectJsonInstructionIntoMessages({
            messages: params.prompt,
            schema: params.responseFormat.schema,
          }),
        }
      : params,
};

/**
 * fetch without undici's own 300 s limits (headers, body). A local model on a
 * busy CPU can take longer than that for the texts, and a non-streaming
 * response sends its headers only when the answer is done. AI_TIMEOUT_MS
 * (the AI SDK's abort signal) is the only limit.
 */
const noTimeoutDispatcher = new Agent({ headersTimeout: 0, bodyTimeout: 0 });
const untimedFetch = ((input: string | URL, init?: RequestInit) =>
  undiciFetch(input, {
    ...(init as object),
    dispatcher: noTimeoutDispatcher,
  })) as unknown as typeof globalThis.fetch;

/**
 * The AI SDK language model for `AI_PROVIDER`. `fetch` is for tests (records
 * the HTTP requests the provider package sends).
 */
export function languageModelFromEnv(
  env: Env,
  opts: { fetch?: typeof globalThis.fetch } = {},
): LanguageModel {
  const { provider, model } = requireAiConfig(env);
  const fetch = opts.fetch ?? untimedFetch;
  const common = {
    apiKey: env.AI_API_KEY,
    baseURL: env.AI_BASE_URL,
    fetch,
  };
  switch (provider) {
    case 'openai':
      return createOpenAI(common)(model);
    case 'anthropic':
      return createAnthropic(common)(model);
    case 'deepseek':
      // JSON mode with the schema in the prompt (DeepSeek has no json_schema).
      return createDeepSeek(common)(model);
    case 'openai-compatible': {
      const jsonSchema = env.AI_STRUCTURED_OUTPUT === 'json_schema';
      const chat = createOpenAICompatible({
        name: 'postomat-llm',
        baseURL: env.AI_BASE_URL!,
        apiKey: env.AI_API_KEY,
        fetch,
        supportsStructuredOutputs: jsonSchema,
      }).chatModel(model);
      // Local models often wrap JSON in a ```json fence: strip it (both modes).
      return wrapLanguageModel({
        model: chat,
        middleware: jsonSchema
          ? [extractJsonMiddleware()]
          : [jsonModeMiddleware, extractJsonMiddleware()],
      });
    }
  }
}

/** Builds the AI service from env. Never returns null: throws on missing config. */
export function createAiFromEnv(
  env: Env,
  logger?: AiLogger,
  opts: { fetch?: typeof globalThis.fetch } = {},
): AiService {
  const log = logger ?? { warn: (m, d) => console.warn(m, d ?? '') };
  // AI SDK warnings go to our logger. The JSON-mode ones are the configured
  // behaviour (schema in the prompt), not a problem.
  globalThis.AI_SDK_LOG_WARNINGS = ({ warnings, provider, model }) => {
    for (const w of warnings) {
      if ('feature' in w && String(w.feature).startsWith('responseFormat'))
        continue;
      log.warn('AI SDK warning', { provider, model, warning: w });
    }
  };
  return createAiService(languageModelFromEnv(env, opts), {
    timeoutMs: env.AI_TIMEOUT_MS,
    reasoning: env.AI_REASONING,
    style: env.AI_PROMPT_STYLE,
    temperature: env.AI_TEMPERATURE,
    textTemperature: env.AI_TEXT_TEMPERATURE,
    logger: log,
  });
}

/** Errors waiting cannot fix: config, refusal, HTTP 4xx (key, model, request). */
const permanent = (e: AiError) =>
  e.kind === 'config' ||
  e.kind === 'refusal' ||
  (e.status !== undefined &&
    e.status >= 400 &&
    e.status < 500 &&
    e.status !== 408 &&
    e.status !== 429);

/**
 * Startup probe: retries (p-retry) until the endpoint answers with a valid
 * structured result or `timeoutMs` is over (a local model may still be
 * loading). Fails at once on errors waiting cannot fix (HTTP 4xx: key, model
 * or request format).
 */
export async function waitForAi(
  ai: AiService,
  opts: {
    timeoutMs: number;
    intervalMs?: number;
    logger?: { info(msg: string, data?: Record<string, unknown>): void };
  },
): Promise<void> {
  let attempts = 0;
  try {
    await pRetry(
      async () => {
        attempts++;
        await ai.probe();
      },
      {
        retries: Number.POSITIVE_INFINITY,
        maxRetryTime: opts.timeoutMs,
        // Backs off (3 s, 6 s, 12 s … at most 30 s) so a rate-limited or
        // loading endpoint is not hammered.
        minTimeout: opts.intervalMs ?? 3000,
        maxTimeout: 30_000,
        factor: 2,
        shouldRetry: ({ error, attemptNumber }) => {
          const err = classify(error);
          if (permanent(err)) return false;
          opts.logger?.info('waiting for the AI endpoint', {
            attempt: attemptNumber,
            kind: err.kind,
          });
          return true;
        },
      },
    );
  } catch (e) {
    const err = classify(e);
    throw new AiError(
      err.kind,
      `AI startup probe failed after ${attempts} attempt(s): ${err.message}`,
      { cause: e, status: err.status },
    );
  }
}

/**
 * For processes that need no AI to start (the web): every call fails with the
 * configuration error, so callers show "KI gerade nicht erreichbar".
 */
export function unavailableAi(error: AiError): AiService {
  const status: AiStatus = {
    lastError: error.message,
    lastErrorAt: new Date().toISOString(),
    lastOkAt: null,
  };
  const fail = async (): Promise<never> => {
    throw error;
  };
  return {
    interpret: fail,
    interpretCandidateReply: fail,
    writeTexts: fail,
    probe: fail,
    status: () => ({ ...status }),
  };
}
