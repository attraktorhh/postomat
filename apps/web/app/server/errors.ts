import {
  InvalidTransitionError,
  WEB_STATUS_LABELS,
  type ChannelId,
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
