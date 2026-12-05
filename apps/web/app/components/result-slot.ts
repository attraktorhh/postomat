import type { PostStatus } from '@postomat/core';

/**
 * Where the editor shows the result of an action whose own form can vanish:
 * a successful „Änderung anfragen“ or „Verwerfen“ changes the status, and the
 * form (with its result slot) is no longer rendered. The result then goes to
 * the decision card at the top of the side column instead.
 */
export type ResultSlot = 'form' | 'decision';

const FORM_VISIBLE: Record<string, (s: PostStatus) => boolean> = {
  request_change: (s) => s === 'zur_freigabe',
  discard: (s) =>
    s === 'sammeln' || s === 'zur_freigabe' || s === 'aenderung_gewuenscht',
};

export function resultSlot(actionKey: string, status: PostStatus): ResultSlot {
  const visible = FORM_VISIBLE[actionKey];
  return !visible || visible(status) ? 'form' : 'decision';
}

/** Action keys whose result moves to the decision card for this status. */
export function decisionKeys(status: PostStatus): string[] {
  return Object.keys(FORM_VISIBLE).filter(
    (k) => resultSlot(k, status) === 'decision',
  );
}
