import {
  CHANNEL_STATUS_LABELS,
  factsLineDm,
  factsLineShort,
  STATUS_LABELS,
  TEXTS_PENDING,
  type ChannelId,
  type ChannelMode,
  type ChannelPostStatus,
  type CheckResult,
  type PostFacts,
  type PostStatus,
  type PostType,
} from '@postomat/core';

/** A Matrix message with plain-text fallback and HTML body. */
export interface MatrixText {
  body: string;
  html: string;
}

export const CHANNEL_NAMES: Record<ChannelId, string> = {
  wordpress: 'Website',
  wiki: 'Wiki',
  meetup: 'Meetup',
  instagram: 'Instagram',
  facebook: 'Facebook',
};

const CHANNEL_ORDER: ChannelId[] = [
  'wordpress',
  'wiki',
  'meetup',
  'instagram',
  'facebook',
];

const esc = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!,
  );

// ---------------- DM texts ----------------

export const DM = {
  notMember:
    'Postomat ist nur für Attraktor-Mitglieder. Frag gern ein Mitglied, ob es deinen Beitrag einreicht.',
  help:
    'So funktioniert’s: Erzähl mir in einem Satz, was du vorhast (Event) oder gebaut hast (Projekt). Ich frage nach, was fehlt, und schicke es ans Medienteam.\n\n' +
    'Du musst keine Befehle tippen, schreib einfach, was du willst. Zum Beispiel:\n• „neu“ – neuen Beitrag starten\n• „status“ – deine Beiträge\n• „abbrechen“ – aktuellen Entwurf verwerfen\n• „abschicken“ – Entwurf ans Medienteam schicken\n• „hilfe“ – diese Hilfe\n\n' +
    'Fotos schickst du einfach hier rein. Texte ändern: schreib z. B. „mach den Text kürzer“.',
  submitted:
    'Ist beim Medienteam 🙌 Fragen, Änderungswünsche und die Links bekommst du hier von mir.',
  cancelled:
    'Okay, den Entwurf habe ich verworfen. Schreib einfach, wenn du etwas Neues hast.',
  nothingToCancel: 'Du hast gerade keinen offenen Entwurf.',
  nothingToSubmit:
    'Du hast gerade keinen Entwurf zum Abschicken. Erzähl einfach, was du vorhast.',
  notReady: 'Mir fehlt noch etwas, bevor ich es abschicken kann.',
  photoWithoutDraft:
    'Danke für das Foto! Erzähl mir bitte erst kurz, worum es geht, dann schick es noch einmal.',
  photoUnsupported:
    'Das Format kenne ich leider nicht. Schick das Foto bitte als JPEG, PNG oder WebP.',
  photoFailed:
    'Das Foto konnte ich gerade nicht speichern. Versuch es bitte gleich noch einmal.',
  photoTooLarge:
    'Das Foto ist mir zu groß (über 25 MB). Schick es bitte etwas kleiner, zum Beispiel als normales Handyfoto.',
  /** `inThread`: the post has a card, so the answer is also in its thread. */
  rueckfrageAck: (inThread: boolean) =>
    `Danke, deine Antwort steht jetzt beim Medienteam${inThread ? ' (im Thread der Karte)' : ''}.`,
  /** Any AI failure (timeout, HTTP error, schema mismatch): nothing changed. */
  aiUnavailable:
    'Ich kann deine Nachricht gerade nicht verarbeiten. Bitte versuch es in ein paar Minuten noch mal.',
  textsPending: TEXTS_PENDING,
  messageTooLong:
    'Deine Nachricht ist sehr lang – fass sie bitte kürzer zusammen.',
  textsFailed: (title: string) =>
    `Die Texte für „${title}“ konnten gerade nicht neu erstellt werden. Das Medienteam versucht es später noch einmal.`,
  confirmCancel: (title: string) =>
    `Deinen Entwurf „${title}“ verwerfen? (ja/nein)`,
  confirmNew: (title: string) =>
    `Du hast schon einen Entwurf „${title}“. Verwerfen und neu anfangen? (ja/nein)`,
  confirmNewUnsent: (title: string) =>
    `Dein Entwurf „${title}“ ist noch nicht abgeschickt. Verwerfen und neu anfangen? (ja/nein) Soll er erst ans Medienteam, antworte „abschicken“ und schreib mir danach den neuen Beitrag.`,
  keepGoing: 'Okay, dann machen wir weiter.',
  textsUpdated:
    'Ich habe die Texte angepasst. Antworte „abschicken“ oder ergänze im Browser eine Notiz fürs Medienteam.',
  /**
   * The Medienteam stopped the approval (✏️, thread reply or web). Information
   * only: replies in the DM do not reach the team, so it asks for none.
   */
  changeRequested: (title: string | undefined, by: string, comment?: string) =>
    `✏️ @${by} aus dem Medienteam möchte an ${title ? `„${title}“` : 'deinem Beitrag'} noch etwas ändern${
      comment ? `: „${comment}“` : '.'
    }\nDu musst nichts tun – das Medienteam passt den Beitrag an und gibt ihn dann frei. Ich melde mich, wenn er online ist.`,
  /** The Medienteam discarded the post (not the author themselves). */
  discarded: (title: string | undefined, by: string) =>
    `Das Medienteam (@${by}) hat ${title ? `„${title}“` : 'deinen Beitrag'} nicht veröffentlicht. Bei Fragen schreib @${by} in Matrix an.`,
  noPosts: 'Du hast noch keine Beiträge. Erzähl einfach, was du vorhast!',
  alreadySubmitted: 'Der Beitrag ist schon beim Medienteam.',
} as const;

export function channelListLine(
  channels: Array<{ channel: ChannelId; mode: ChannelMode }>,
): string {
  const names = CHANNEL_ORDER.filter((c) =>
    channels.some((x) => x.channel === c && x.mode !== 'off'),
  ).map((c) => CHANNEL_NAMES[c]);
  return [...names, 'DE + EN'].join(' · ');
}

export function dmSummary(input: {
  type: PostType;
  facts: PostFacts;
  channels: Array<{ channel: ChannelId; mode: ChannelMode }>;
  url: string;
  excerpt?: string;
}): MatrixText {
  const f = input.facts;
  // Projekt: the excerpt already quotes the description, so only the type here.
  const facts = input.type === 'event' ? factsLineDm(f) : 'Projekt';
  const lines = [
    'Super, so schicke ich es ans Medienteam:',
    '',
    `${f.title ?? ''}`,
    facts,
    input.excerpt ? `„${input.excerpt}“` : '',
    channelListLine(input.channels),
    '',
    `Alle Texte ansehen ↗ ${input.url}`,
  ].filter((l, i, a) => l !== '' || (a[i - 1] ?? '') !== '');
  const html = [
    'Super, so schicke ich es ans Medienteam:',
    `<blockquote><b>${esc(f.title ?? '')}</b><br>${esc(facts)}${
      input.excerpt ? `<br><i>„${esc(input.excerpt)}“</i>` : ''
    }<br>${esc(channelListLine(input.channels))}</blockquote>`,
    `<a href="${esc(input.url)}">Alle Texte ansehen ↗</a>`,
  ].join('<br>');
  return { body: lines.join('\n'), html };
}

export const DM_SUBMIT_HINT =
  'Antworte „abschicken“ oder ergänze im Browser eine Notiz fürs Medienteam.';

/**
 * DM after approval and the auto channels. Says "online" only when at least
 * one link exists; otherwise (copy channels only, or every auto channel
 * failed) it only confirms the approval.
 */
export function dmPublished(
  title: string,
  links: Array<{ channel: ChannelId; url: string }>,
): string {
  if (!links.length)
    return `👍 Dein Beitrag „${title}“ ist freigegeben. Ich schicke dir die Links, sobald er online ist.`;
  const lines = links.map((l) => `• ${CHANNEL_NAMES[l.channel]}: ${l.url}`);
  return `✅ Dein ${title} ist online!\n${lines.join('\n')}`;
}

export function dmFollowUp(
  title: string,
  channel: ChannelId,
  url: string,
): string {
  return `🔗 ${CHANNEL_NAMES[channel]} zu „${title}“ ist da: ${url}`;
}

export function dmRueckfrage(
  title: string,
  question: string,
  from: string,
): string {
  return `Frage vom Medienteam (@${from}) zu „${title}“:\n${question}\n\nAntworte einfach hier – deine Antwort geht ans Medienteam.`;
}

export function dmStatus(
  posts: Array<{ id: number; title: string; status: PostStatus; url: string }>,
): string {
  if (!posts.length) return DM.noPosts;
  const lines = posts.map(
    (p) =>
      `• ${p.title}: ${p.status === 'sammeln' ? 'Entwurf' : memberLabel(p.status)} – ${p.url}`,
  );
  return `Deine Beiträge:\n${lines.join('\n')}`;
}

function memberLabel(status: PostStatus): string {
  switch (status) {
    case 'zur_freigabe':
    case 'aenderung_gewuenscht':
      return 'Beim Medienteam';
    case 'geplant':
      return 'Geplant';
    case 'online':
      return 'Online';
    case 'verworfen':
      return 'Verworfen';
    default:
      return 'Entwurf';
  }
}

export function dmGreeting(name: string): string {
  return `Hi ${name}! Erzähl einfach, was du vorhast oder gemacht hast. Ein Satz reicht.`;
}

// ---------------- #medienteam card ----------------

export interface CardChannel {
  channel: ChannelId;
  mode: ChannelMode;
  status: ChannelPostStatus;
  url?: string | null;
  error?: string | null;
}

export interface CardInput {
  title: string;
  authorUsername: string;
  version: number;
  status: PostStatus;
  approvedBy?: string | null;
  type: PostType;
  facts: PostFacts;
  instagramExcerpt?: string;
  channels: CardChannel[];
  note?: string | null;
  checks: CheckResult[];
  editUrl: string;
}

/** Status label of the card's status line (the line also carries "vN"). */
export function cardStatusLabel(
  input: Pick<CardInput, 'status' | 'approvedBy'>,
): string {
  switch (input.status) {
    case 'geplant':
      return `Freigegeben · @${input.approvedBy ?? '?'}`;
    default:
      return STATUS_LABELS[input.status];
  }
}

/** Status emoji: the meaning never depends on colour alone (label follows). */
const STATUS_EMOJI: Record<PostStatus, string> = {
  sammeln: '⚪',
  zur_freigabe: '🟡',
  aenderung_gewuenscht: '🟠',
  geplant: '🔵',
  online: '🟢',
  verworfen: '🔴',
};

const TYPE_EMOJI: Record<PostType, string> = {
  event: '🎉',
  projekt: '🛠️',
};

/**
 * How each active channel will go out, grouped: auto channels first, then the
 * Meetup copy helper, then the IG/FB copy templates.
 */
export function channelChips(channels: CardChannel[]): string[] {
  const active = channels.filter((c) => c.mode !== 'off');
  const chips: string[] = [];
  const names = (cs: CardChannel[]) =>
    cs.map((c) => CHANNEL_NAMES[c.channel]).join(' + ');
  const auto = active.filter((c) => c.mode === 'auto');
  if (auto.length)
    chips.push(`${names(auto)}: Postomat veröffentlicht bei Freigabe`);
  const copy = active.filter((c) => c.mode === 'copy');
  const helper = copy.filter(
    (c) => c.channel !== 'instagram' && c.channel !== 'facebook',
  );
  for (const c of helper)
    chips.push(`${CHANNEL_NAMES[c.channel]}: selbst anlegen (Kopierhilfe)`);
  const social = copy.filter(
    (c) => c.channel === 'instagram' || c.channel === 'facebook',
  );
  if (social.length)
    chips.push(`${names(social)}: selbst posten (Kopiervorlage)`);
  return chips;
}

/** One channel after approval: label, result and (when there is one) link. */
function channelResult(c: CardChannel): { text: string; url?: string } {
  const name = CHANNEL_NAMES[c.channel];
  if (c.status === 'fehler') return { text: `⚠️ ${name}: Fehler` };
  const label =
    c.status === 'erledigt' && c.channel === 'meetup'
      ? 'Gefunden'
      : CHANNEL_STATUS_LABELS[c.status];
  return { text: `${name}: ${label}`, url: c.url ?? undefined };
}

/** Checks summary: one line when all pass, else only the failing ones. */
function checksSummary(checks: CheckResult[]): {
  head: string;
  failing: string[];
} | null {
  if (!checks.length) return null;
  const failing = checks.filter((c) => !c.ok).map((c) => `⚠️ ${c.label}`);
  const okCount = checks.length - failing.length;
  if (!failing.length)
    return { head: `✅ Alle ${checks.length} Prüfungen ok`, failing };
  return {
    head: `Prüfungen (${okCount} von ${checks.length} ok)`,
    failing,
  };
}

/**
 * The #medienteam review card: heading, status line, facts, IG excerpt,
 * channels, note, checks and an action footer. HTML uses only tags from
 * Matrix's `org.matrix.custom.html` allow-list (no tables, no nested lists);
 * the plain body mirrors the same structure line by line.
 */
export function renderCard(input: CardInput): MatrixText {
  const heading = `${TYPE_EMOJI[input.type]} ${input.title}`;
  const statusLabel = cardStatusLabel(input);
  const statusMeta = `v${input.version} · von @${input.authorUsername}`;
  const statusEmoji = STATUS_EMOJI[input.status];
  const facts = `📅 ${factsLineShort(input.type, input.facts)}`;
  const approvedPhase = input.status === 'geplant' || input.status === 'online';
  const active = input.channels.filter((c) => c.mode !== 'off');
  const channelLines = approvedPhase
    ? active.map(channelResult)
    : channelChips(input.channels).map((text) => ({
        text,
        url: undefined as string | undefined,
      }));
  const checks = checksSummary(input.checks);
  const footer = cardFooter(input);
  const note = input.note
    ? `Notiz von @${input.authorUsername}: „${input.note}“`
    : '';

  const body = [
    heading,
    `${statusEmoji} ${statusLabel} · ${statusMeta}`,
    facts,
    input.instagramExcerpt ? `IG: „${input.instagramExcerpt}“` : '',
    channelLines.length
      ? [
          'Kanäle:',
          ...channelLines.map(
            (l) => `• ${l.text}${l.url ? ` – ${l.url}` : ''}`,
          ),
        ].join('\n')
      : '',
    note ? `💬 ${note}` : '',
    checks
      ? [checks.head, ...checks.failing.map((f) => `• ${f}`)].join('\n')
      : '',
    footer.text,
    `➡️ ${footer.link}: ${input.editUrl}`,
  ]
    .filter(Boolean)
    .join('\n');

  const html = [
    `<h4>${esc(heading)}</h4>`,
    `<p>${statusEmoji} <b>${esc(statusLabel)}</b> · ${esc(statusMeta)}</p>`,
    `<p>${esc(facts)}</p>`,
    input.instagramExcerpt
      ? `<blockquote><i>IG:</i> „${esc(input.instagramExcerpt)}“</blockquote>`
      : '',
    channelLines.length
      ? `<p><b>Kanäle</b></p><ul>${channelLines
          .map(
            (l) =>
              `<li>${esc(l.text)}${
                l.url ? ` – <a href="${esc(l.url)}">${esc(l.url)}</a>` : ''
              }</li>`,
          )
          .join('')}</ul>`
      : '',
    note
      ? `<blockquote>💬 <b>Notiz von @${esc(input.authorUsername)}:</b> „${esc(input.note ?? '')}“</blockquote>`
      : '',
    checks
      ? checks.failing.length
        ? `<p><b>${esc(checks.head)}</b></p><ul>${checks.failing
            .map((f) => `<li>${esc(f)}</li>`)
            .join('')}</ul>`
        : `<p>${esc(checks.head)}</p>`
      : '',
    `<p>${footer.text ? `${esc(footer.text)}<br>` : ''}➡️ <a href="${esc(input.editUrl)}">${esc(footer.link)}</a></p>`,
  ]
    .filter(Boolean)
    .join('');
  return { body, html };
}

/** "Website und Wiki": names joined for running text. */
function joinNames(names: string[]): string {
  return names.length <= 1
    ? names.join('')
    : `${names.slice(0, -1).join(', ')} und ${names.at(-1)}`;
}

/**
 * Card footer: what the Medienteam can do in the current state, and who is
 * affected (the public for auto channels, @author by DM for change requests).
 */
function cardFooter(
  input: Pick<CardInput, 'status' | 'authorUsername' | 'channels'>,
): { text: string; link: string } {
  const author = `@${input.authorUsername}`;
  switch (input.status) {
    case 'zur_freigabe': {
      const auto = input.channels
        .filter((c) => c.mode === 'auto')
        .map((c) => CHANNEL_NAMES[c.channel]);
      const approve = auto.length
        ? `👍 = freigeben (${joinNames(auto)} ${auto.length > 1 ? 'gehen' : 'geht'} sofort online)`
        : '👍 = freigeben';
      return {
        text: `${approve} · ✏️ oder Antwort im Thread = zurück in Bearbeitung – die Antwort geht per DM an ${author}`,
        link: 'Im Browser bearbeiten',
      };
    }
    case 'aenderung_gewuenscht':
      return {
        text: `Jemand aus dem Medienteam ändert den Beitrag im Browser und klickt „Erneut zur Freigabe“. ${author} ist informiert. Antworten im Thread bleiben intern.`,
        link: 'Im Browser bearbeiten',
      };
    default:
      return { text: '', link: 'Im Browser ansehen' };
  }
}

export const THREAD = {
  selfApproval: 'Eigene Beiträge kann man nicht selbst freigeben 🙂',
  outdated: 'Bitte erst die neue Version zur Freigabe stellen.',
  blocked: (reasons: string[]) =>
    `Freigabe nicht möglich: ${reasons.join(' · ')}`,
  /**
   * Thread note when a change was requested. `comment` is left out when the
   * request itself was a thread reply (it is already in the thread).
   */
  changeRequested: (who: string, author: string, comment?: string) =>
    `✏️ Änderung gewünscht von @${who}${comment ? `: „${comment}“` : ''}. ${
      who === author ? '' : `@${author} ist per DM informiert. `
    }Im Browser ändern und „Erneut zur Freigabe“ klicken.`,
  newVersion: (v: number) => `Neue Version v${v} zur Freigabe.`,
  meetupQuestion: (
    title: string,
    candidates: Array<{ title: string; when: string }>,
  ) =>
    `Ist eins davon das Meetup-Event zu „${title}“?\n${candidates
      .map(
        (c, i) =>
          `${['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣'][i] ?? `${i + 1}.`} ${c.title} (${c.when})`,
      )
      .join('\n')}\n– antworte mit der Zahl oder „nein“`,
  meetupLinked: (url: string) => `Meetup verlinkt: ${url}`,
  meetupDeclined:
    'Okay, ich suche weiter im Feed. Den Link kannst du auch im Browser eintragen.',
};

/** Top-level message after approval and the auto channels. */
export function approvedSummary(input: {
  approver: string;
  channels: CardChannel[];
  copyHelperUrl: string;
}): MatrixText {
  const online = input.channels.filter(
    (c) => c.mode === 'auto' && c.status === 'veroeffentlicht',
  );
  const failed = input.channels.filter(
    (c) => c.mode === 'auto' && c.status === 'fehler',
  );
  const copy = input.channels.filter((c) => c.mode === 'copy');
  const names = (cs: CardChannel[]) => {
    const n = cs.map((c) => CHANNEL_NAMES[c.channel]);
    return n.length <= 1
      ? n.join('')
      : `${n.slice(0, -1).join(', ')} und ${n.at(-1)}`;
  };
  const parts = [`Freigegeben von @${input.approver}.`];
  if (online.length)
    parts.push(
      `${names(online)} ${online.length > 1 ? 'sind' : 'ist'} online.`,
    );
  for (const f of failed) parts.push(`⚠️ ${CHANNEL_NAMES[f.channel]}: Fehler`);
  let body = parts.join(' ');
  const items = [
    ...online.map(
      (c) =>
        `<li>🟢 ${esc(CHANNEL_NAMES[c.channel])}: online${
          c.url ? ` – <a href="${esc(c.url)}">${esc(c.url)}</a>` : ''
        }</li>`,
    ),
    ...failed.map(
      (c) => `<li>⚠️ ${esc(CHANNEL_NAMES[c.channel])}: Fehler</li>`,
    ),
  ];
  let html = `<p>🔵 <b>Freigegeben</b> von @${esc(input.approver)}.</p>${
    items.length ? `<ul>${items.join('')}</ul>` : ''
  }`;
  if (copy.length) {
    const ask = `@${input.approver}: ${names(copy)} ${copy.length > 1 ? 'brauchen' : 'braucht'} dich kurz 👉 Kopierhilfe öffnen`;
    body += `\n${ask} ${input.copyHelperUrl}`;
    html += `<p>${esc(ask.replace(/ Kopierhilfe öffnen$/, ''))} <a href="${esc(input.copyHelperUrl)}">Kopierhilfe öffnen</a></p>`;
  }
  return { body, html };
}
