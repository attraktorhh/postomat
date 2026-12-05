import { Chip } from '@heroui/react';
import {
  CHANNEL_STATUS_LABELS,
  MEMBER_STEPS,
  WEB_STATUS_LABELS,
  type ChannelPostStatus,
  type CheckLevel,
  type MemberStage,
  type PostStatus,
} from '@postomat/core';

/**
 * The one place that maps statuses to colours. Meaning, everywhere:
 *   accent  = in review / planned (zur_freigabe, geplant, wartet)
 *   warning = needs action (aenderung_gewuenscht, kopieren)
 *   success = online / done (online, veroeffentlicht, erledigt)
 *   danger  = error / discarded (fehler, verworfen)
 *   default = neutral (entwurf, übersprungen, aus)
 */
export type StatusColor =
  'default' | 'accent' | 'success' | 'warning' | 'danger';

export const POST_STATUS_COLOR: Record<PostStatus, StatusColor> = {
  sammeln: 'default',
  zur_freigabe: 'accent',
  aenderung_gewuenscht: 'warning',
  geplant: 'accent',
  online: 'success',
  verworfen: 'danger',
};

export const CHANNEL_STATUS_COLOR: Record<ChannelPostStatus, StatusColor> = {
  entwurf: 'default',
  wartet: 'accent',
  veroeffentlicht: 'success',
  fehler: 'danger',
  kopieren: 'warning',
  erledigt: 'success',
  uebersprungen: 'default',
  aus: 'default',
};

/** Text colour class for a status (AA contrast on the page background). */
export const STATUS_TEXT: Record<StatusColor, string> = {
  default: 'text-muted',
  accent: 'text-accent-text',
  success: 'text-success-text',
  warning: 'text-warning-text',
  danger: 'text-danger-text',
};

/** A failed check: blocking ones are danger, warnings are warning. */
export function checkColor(c: { ok: boolean; level: CheckLevel }): StatusColor {
  return c.ok ? 'success' : c.level === 'block' ? 'danger' : 'warning';
}

function StatusChip({
  color,
  children,
  size = 'md',
}: {
  color: StatusColor;
  children: React.ReactNode;
  size?: 'sm' | 'md' | 'lg';
}) {
  return (
    <Chip color={color} variant="soft" size={size}>
      {children}
    </Chip>
  );
}

/**
 * Member stepper "Eingereicht → Beim Medienteam → Geplant → Online": finished
 * steps get ✓, the step in progress is highlighted (aria-current="step").
 */
export function Stepper({
  stage,
}: {
  stage: Pick<MemberStage, 'done' | 'current' | 'discarded'>;
}) {
  if (stage.discarded) return <StatusChip color="danger">Verworfen</StatusChip>;
  return (
    <ol
      className="flex flex-wrap items-center gap-1 text-xs"
      aria-label="Status"
    >
      {MEMBER_STEPS.map((s, i) => {
        const done = i < stage.done && i !== stage.current;
        const current = i === stage.current;
        return (
          <li
            key={s}
            aria-current={current ? 'step' : undefined}
            className={`rounded-full px-2 py-0.5 font-medium ${
              current
                ? 'bg-accent text-accent-foreground'
                : done
                  ? 'bg-success/15 text-success-text'
                  : 'bg-default text-muted'
            }`}
          >
            {done ? '✓ ' : ''}
            {s}
          </li>
        );
      })}
    </ol>
  );
}

/** Internal post status (Redaktion view). Members see their stage instead. */
export function StatusTape({
  status,
  version,
  size,
}: {
  status: PostStatus;
  version?: number;
  size?: 'sm' | 'md' | 'lg';
}) {
  return (
    <StatusChip color={POST_STATUS_COLOR[status] ?? 'default'} size={size}>
      {version && version > 1 && status === 'zur_freigabe'
        ? `v${version} · `
        : ''}
      {WEB_STATUS_LABELS[status] ?? status}
    </StatusChip>
  );
}

/** The member's stage as one chip ("Entwurf", "Beim Medienteam", …). */
export function StageTape({
  stage,
  size,
}: {
  stage: MemberStage;
  size?: 'sm' | 'md' | 'lg';
}) {
  const color: StatusColor = stage.discarded
    ? 'danger'
    : stage.draft
      ? 'default'
      : stage.current === -1
        ? 'success'
        : 'accent';
  return (
    <StatusChip color={color} size={size}>
      {stage.label}
    </StatusChip>
  );
}

export function ChannelStatus({
  status,
  channel,
}: {
  status: ChannelPostStatus;
  channel?: string;
}) {
  return (
    <StatusChip color={CHANNEL_STATUS_COLOR[status] ?? 'default'}>
      {status === 'erledigt' && channel === 'meetup'
        ? 'Gefunden'
        : (CHANNEL_STATUS_LABELS[status] ?? status)}
    </StatusChip>
  );
}

/** How a channel goes out: Postomat publishes it, or you post it yourself. */
export function ModeTape({ mode }: { mode: string }) {
  const [label, title] =
    mode === 'auto'
      ? ['automatisch', 'Postomat veröffentlicht nach der Freigabe']
      : mode === 'copy'
        ? ['Kopiervorlage', 'Postest du nach der Freigabe selbst (Kopierhilfe)']
        : ['aus', 'Wird nicht veröffentlicht'];
  return (
    <span
      title={title}
      className="rounded bg-default px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-muted uppercase"
    >
      {label}
    </span>
  );
}

/** One check line: ✓, ⛔ (blocks Freigabe) or ! (hint) plus label, coloured by severity. */
export function CheckItem({
  check,
}: {
  check: { ok: boolean; level: CheckLevel; label: string };
}) {
  const color = checkColor(check);
  return (
    <li className={`flex gap-2 ${check.ok ? '' : STATUS_TEXT[color]}`}>
      <span aria-hidden className={check.ok ? 'text-success-text' : ''}>
        {check.ok ? '✓' : check.level === 'block' ? '⛔' : '⚠️'}
      </span>
      <span>
        <span className="sr-only">{check.ok ? 'OK: ' : ''}</span>
        {check.label}
        {!check.ok && (
          <span className="text-meta">
            {check.level === 'block' ? ' · blockiert Freigabe' : ' · Hinweis'}
          </span>
        )}
      </span>
    </li>
  );
}
