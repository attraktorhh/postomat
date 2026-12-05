import {
  InvalidTransitionError,
  WEB_STATUS_LABELS,
  type ChannelId,
  type PostStatus,
} from '@postomat/core';
import { CHANNEL_NAMES } from '@postomat/templates';

/** Message for a failed form action, in German for invalid status changes. */
export function actionError(e: unknown): string {
  if (e instanceof InvalidTransitionError)
    return `Das geht im Status „${WEB_STATUS_LABELS[e.from]}“ nicht (nicht möglich: ${WEB_STATUS_LABELS[e.to]}).`;
  return e instanceof Error ? e.message : String(e);
}

/** "Website und Wiki": channel names for running text. */
export function channelList(channels: ChannelId[]): string {
  const names = channels.map((c) => CHANNEL_NAMES[c]);
  return names.length > 1
    ? `${names.slice(0, -1).join(', ')} und ${names[names.length - 1]}`
    : (names[0] ?? '');
}

/**
 * Success text after a web approval: what goes public now (the real auto
 * channels), what the reviewer still posts, and that @author is told.
 */
export function approvedText(auto: ChannelId[], author: string): string {
  if (!auto.length)
    return `Freigegeben. Alle Kanäle postest du selbst – trag die Links in der Kopierhilfe ein. @${author} bekommt sie per DM.`;
  return `Freigegeben. ${channelList(auto)} ${auto.length > 1 ? 'gehen' : 'geht'} jetzt öffentlich online. @${author} bekommt die Links per DM, sobald es online ist.`;
}

/**
 * Decision card text for states without a decision to make: who acts next
 * (or that nobody has to). `null` where the card has its own buttons.
 */
export function decisionNote(
  status: PostStatus,
  who: {
    author: string;
    approvedBy?: string | null;
    discardedBy?: string | null;
    /** "Website und Wiki" – channels Postomat publishes itself. */
    autoNames?: string;
    /** "Meetup und Instagram" – channels the Medienteam posts by hand. */
    copyNames?: string;
  },
): string | null {
  const author = `@${who.author}`;
  const by = (u?: string | null) => (u ? ` von @${u}` : '');
  switch (status) {
    case 'sammeln':
      return `Entwurf – ${author} hat ihn noch nicht ans Medienteam geschickt (im Chat mit @postomat oder auf der Beitragsseite). Freigeben geht erst danach.`;
    case 'geplant':
      return [
        `Freigegeben${by(who.approvedBy)}.`,
        who.autoNames && `${who.autoNames} veröffentlicht Postomat.`,
        who.copyNames &&
          `${who.copyNames} postet jemand aus dem Medienteam selbst über die Kopierhilfe (siehe „Status der Kanäle“).`,
        `${author} bekommt die Links per DM.`,
      ]
        .filter(Boolean)
        .join(' ');
    case 'online':
      return `Online – freigegeben${by(who.approvedBy)}. Die Links stehen unter „Status der Kanäle“; ${author} hat sie per DM bekommen.`;
    case 'verworfen':
      return `Verworfen${by(who.discardedBy)} – wird nicht veröffentlicht. Hier ist nichts mehr zu tun.`;
    default:
      return null;
  }
}
