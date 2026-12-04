/**
 * Four member conversations, played by a member who answers whatever the bot
 * asks. The e2e suite runs them against the scripted AI (member-chats.spec.ts);
 * the chat benchmark (chat-bench.ts) runs them against a real model.
 */
import { Harness, testPhoto } from './harness.ts';

export type Step = { say: string } | { photo: true };

/** What the member answers when the bot asks for it. */
export type Answer =
  | 'title'
  | 'description'
  | 'date'
  | 'startTime'
  | 'places'
  | 'costs'
  | 'trickiest'
  | 'photo'
  | 'consent'
  | 'type'
  | 'confirm';

/**
 * The member first says the opening lines, then answers whatever the bot asks
 * (from `answers`), and once the summary is there sends the review lines. So a
 * model that misses something gets asked again, as in real life, instead of
 * the script talking past it.
 */
export interface Scenario {
  name: string;
  opening: Step[];
  answers: Partial<Record<Answer, Step>>;
  review: Step[];
}

const say = (text: string): Step => ({ say: text });
const PHOTO: Step = { photo: true };

export const MEMBER = '@lena:localhost';

export const SCENARIOS: Scenario[] = [
  {
    name: 'Lötkurs (Event, Korrektur, Foto, Textwunsch)',
    opening: [
      say('Hallo'),
      say('Ich will nächsten Freitag einen Lötkurs für Anfänger machen'),
      say(
        'Nee, den Freitag danach, also 11.12.! 18 Uhr, max. 8 Leute, 5 € fürs Material',
      ),
    ],
    answers: {
      title: say('Lötkurs für Anfänger'),
      description: say(
        'Wir löten zusammen ein kleines Blinklicht, Vorkenntnisse braucht ihr keine.',
      ),
      date: say('11.12.'),
      startTime: say('18 Uhr'),
      places: say('8'),
      costs: say('5 € Material'),
      photo: PHOTO,
      consent: say('1'),
      type: say('1'),
    },
    review: [
      say(
        'Mach den Text bitte etwas lockerer und erwähn, dass Lötkolben da sind',
      ),
      say('abschicken'),
    ],
  },
  {
    name: 'Nixie-Uhr (Projekt)',
    opening: [say('Ich habe eine Nixie-Uhr gebaut')],
    answers: {
      title: say('Nixie-Uhr'),
      description: say(
        'Eine Uhr mit sechs alten russischen Nixie-Röhren, gesteuert von einem ESP32, die Zeit kommt per WLAN.',
      ),
      trickiest: say(
        'Die Hochspannung von 170 V sauber hinzukriegen, ohne dass was abraucht',
      ),
      photo: PHOTO,
      consent: say('nee, keiner drauf'),
      type: say('2'),
    },
    review: [say('passt so, schick’s ab')],
  },
  {
    name: 'Repair Café (alles in einem Satz, Korrektur)',
    opening: [
      say('Was kannst du eigentlich?'),
      say(
        'Wir machen am ersten Samstag im Dezember ein Repair Café, 14–18 Uhr, kostenlos, jeder kann kaputte Sachen mitbringen',
      ),
    ],
    answers: {
      title: say('Repair Café'),
      description: say(
        'Bring kaputte Sachen mit, wir reparieren sie gemeinsam.',
      ),
      date: say('5.12.'),
      startTime: say('14 Uhr'),
      places: say('egal'),
      costs: say('kostenlos'),
      photo: say('nö'),
      type: say('Event'),
    },
    review: [say('ach, und eigentlich erst ab 15 Uhr'), say('abschicken')],
  },
  {
    name: '3D-Druck (Abbruch)',
    opening: [
      say('Ich möchte einen 3D-Druck-Workshop machen'),
      say('Dienstag in zwei Wochen um 19 Uhr'),
      say('vergiss es, lösch den Entwurf'),
    ],
    answers: { confirm: say('jo, weg damit') },
    review: [],
  },
];

/** Which answer a bot message asks for (the bot's question texts). */
const QUESTIONS: Array<[RegExp, Answer]> = [
  [/verwerfen\?|\(ja\/nein\)/, 'confirm'],
  [/Was möchtest du einreichen/, 'type'],
  [/Personen erkennbar/, 'consent'],
  [/Foto dazu|ein Foto davon/, 'photo'],
  [/Titel lauten/, 'title'],
  [/Worum geht|Was hast du gebaut/, 'description'],
  [/welchem Tag|kein Datum/, 'date'],
  [/wie viel Uhr|keine Uhrzeit/, 'startTime'],
  [/Wie viele Plätze/, 'places'],
  [/Kostet es etwas/, 'costs'],
  [/Kniffligste/, 'trickiest'],
];
export const asked = (bot: string): Answer | undefined =>
  QUESTIONS.find(([re]) => re.test(bot))?.[1];

const DONE = /Ist beim Medienteam|habe ich verworfen/;
const SUMMARY = /so schicke ich es ans Medienteam|Ich habe die Texte angepasst/;
/** A chat that is not done after this many member messages has failed. */
export const MAX_TURNS = 14;

export interface Turn {
  user: string;
  bot: string[];
  ms: number;
}

export interface ChatResult {
  name: string;
  /** Submitted (or discarded, in the cancel scenario) within MAX_TURNS. */
  done: boolean;
  turns: Turn[];
}

/** Plays one scenario on a started harness. `onTurn` sees each turn as it ends. */
export async function playChat(
  h: Harness,
  sc: Scenario,
  onTurn: (turn: Turn) => void = () => undefined,
): Promise<ChatResult> {
  const chat: ChatResult = { name: sc.name, done: false, turns: [] };
  const opening = [...sc.opening];
  const review = [...sc.review];
  let photo: Buffer | undefined;
  let last = '';
  let summarySeen = false;
  let sentSubmit = false;
  for (let i = 0; i < MAX_TURNS; i++) {
    const want = asked(last);
    const step =
      opening.shift() ??
      (want && sc.answers[want]) ??
      (summarySeen ? review.shift() : undefined) ??
      (!sentSubmit && summarySeen ? say('abschicken') : undefined);
    if (!step) break;
    if ('say' in step && step.say === 'abschicken') sentSubmit = true;
    const t = performance.now();
    const bot =
      'say' in step
        ? await h.dm(MEMBER, step.say)
        : await h.photo(MEMBER, (photo ??= await testPhoto()));
    const turn: Turn = {
      user: 'say' in step ? step.say : '📷 [Foto]',
      bot,
      ms: performance.now() - t,
    };
    chat.turns.push(turn);
    onTurn(turn);
    const all = bot.join('\n');
    if (DONE.test(all)) {
      chat.done = true;
      break;
    }
    // A summary asks nothing, though it and its lead-in quote the answers
    // ("keine Personen erkennbar", the trickiest part).
    if (SUMMARY.test(all)) {
      summarySeen = true;
      last = '';
    } else {
      // The question is in the last message that asks one.
      last = [...bot].reverse().find((b) => asked(b)) ?? bot.at(-1) ?? '';
    }
  }
  return chat;
}
