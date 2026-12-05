import type { PostStatus } from '@postomat/core';

/**
 * Where the editor shows the result of an action whose own form can vanish:
 * a successful „Änderung anfragen“ or „Verwerfen“ changes the status, and the
 * form (with its result slot) is no longer rendered. The result then goes to
 * the decision card at the top of the side column instead.
 */
export type ResultSlot = 'form' | 'decision';

/** Still open for changes: Rückfrage and Verwerfen are possible. */
export const isOpen = (s: PostStatus) =>
  s === 'sammeln' || s === 'zur_freigabe' || s === 'aenderung_gewuenscht';

/**
 * When each vanishing form is rendered. The route uses `formVisible` for the
 * forms themselves, so this table is the single source for both.
 */
const FORM_VISIBLE = {
  request_change: (s: PostStatus) => s === 'zur_freigabe',
  ask: isOpen,
  discard: isOpen,
} satisfies Record<string, (s: PostStatus) => boolean>;

export type VanishingForm = keyof typeof FORM_VISIBLE;

export function formVisible(form: VanishingForm, status: PostStatus): boolean {
  return FORM_VISIBLE[form](status);
}

export function resultSlot(actionKey: string, status: PostStatus): ResultSlot {
  const visible = (FORM_VISIBLE as Record<string, (s: PostStatus) => boolean>)[
    actionKey
  ];
  return !visible || visible(status) ? 'form' : 'decision';
}

/** Action keys whose result moves to the decision card for this status. */
export function decisionKeys(status: PostStatus): string[] {
  return Object.keys(FORM_VISIBLE).filter(
    (k) => resultSlot(k, status) === 'decision',
  );
}
