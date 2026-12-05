import { Alert, Button, Spinner } from '@heroui/react';
import { Link } from 'react-router';

/**
 * Page header pattern: optional back link, title (h1), a facts/subtitle line
 * and the status chip on the right. Wraps below the title on narrow screens.
 */
export function PageHeader({
  title,
  meta,
  status,
  back,
  children,
}: {
  title: React.ReactNode;
  meta?: React.ReactNode;
  status?: React.ReactNode;
  back?: { to: string; label: string };
  children?: React.ReactNode;
}) {
  return (
    <header className="grid gap-2">
      {back && (
        <Link
          to={back.to}
          className="w-fit text-meta text-muted hover:text-foreground hover:underline"
        >
          ← {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="grid min-w-0 gap-1">
          <h1 className="text-title [overflow-wrap:anywhere]">{title}</h1>
          {meta && <p className="text-meta text-muted">{meta}</p>}
        </div>
        {status && <div className="shrink-0 pt-1">{status}</div>}
      </div>
      {children}
    </header>
  );
}

/**
 * A titled content section on a card surface. `tone="danger"` marks the
 * danger zone (red border, kept at the bottom of a page).
 */
export function Section({
  title,
  description,
  actions,
  children,
  tone = 'default',
  id,
  className = '',
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  tone?: 'default' | 'danger';
  id?: string;
  className?: string;
}) {
  const headingId = id ? `${id}-title` : undefined;
  return (
    // HeroUI Card styles on a <section> landmark.
    <section
      aria-labelledby={headingId}
      className={`card card--default min-w-0 gap-3 ${tone === 'danger' ? 'border border-danger/40' : ''} ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid min-w-0 gap-0.5">
          <h2
            id={headingId}
            className={`text-heading ${tone === 'danger' ? 'text-danger-text' : ''}`}
          >
            {title}
          </h2>
          {description && <p className="text-meta text-muted">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

type NoticeStatus = 'default' | 'accent' | 'success' | 'warning' | 'danger';

/** Inline message with the matching status colour (HeroUI Alert). */
export function Notice({
  status,
  title,
  children,
  action,
}: {
  status: NoticeStatus;
  title?: React.ReactNode;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <Alert status={status} role={status === 'danger' ? 'alert' : 'status'}>
      <Alert.Indicator />
      <Alert.Content>
        {title && <Alert.Title>{title}</Alert.Title>}
        {children && <Alert.Description>{children}</Alert.Description>}
      </Alert.Content>
      {action}
    </Alert>
  );
}

export type ActionResult = { ok?: string; error?: string } | undefined;

/** Success or error of the last action, shown next to the action. */
export function ActionResultNotice({ result }: { result: ActionResult }) {
  if (result?.error) return <Notice status="danger">{result.error}</Notice>;
  if (result?.ok) return <Notice status="success">{result.ok}</Notice>;
  return null;
}

/** Inset block for quoted text (notes, questions). */
export function Quote({
  label,
  children,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <figure className="grid gap-1 rounded-xl bg-surface-secondary px-3 py-2">
      <figcaption className="pm-eyebrow">{label}</figcaption>
      <blockquote className="text-body [overflow-wrap:anywhere]">
        „{children}“
      </blockquote>
    </figure>
  );
}

/**
 * Submit button with a visible pending state. HeroUI's `isPending` only
 * disables the button; the spinner has to be rendered by the children.
 */
export function PendingButton({
  children,
  className,
  ...props
}: Omit<React.ComponentProps<typeof Button>, 'children' | 'className'> & {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Button
      {...props}
      // Full-width labels name people and channels: let them wrap.
      className={[props.fullWidth ? 'pm-wrap' : '', className ?? '']
        .join(' ')
        .trim()}
    >
      {({ isPending }) => (
        <>
          {isPending && <Spinner color="current" size="sm" />}
          {children}
        </>
      )}
    </Button>
  );
}
