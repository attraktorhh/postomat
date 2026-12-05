import {
  Form,
  NavLink,
  useActionData,
  useLoaderData,
  useNavigation,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
} from 'react-router';
import { CHANNELS, type ChannelId } from '@postomat/core';
import { COPY_IMAGE_FORMAT } from '@postomat/channel-copy';
import { CHANNEL_NAMES } from '@postomat/templates';
import {
  getChannel,
  isDbId,
  getPost,
  setChannelLink,
  skipChannel,
} from '@postomat/workflow';
import { requireUser } from '../server/auth.server';
import { actionError } from '../server/errors';
import { getDeps } from '../server/deps.server';
import { copyActionSchema, formFields, parseForm } from '../server/forms';
import { loadPostView } from '../server/views.server';
import { Shell } from '../components/shell';
import { CopyFields } from '../components/copy-button';
import { ChannelStatus } from '../components/status';
import { bannerSrc } from '../urls';
import {
  ActionResultNotice,
  Notice,
  PageHeader,
  Section,
  PendingButton,
} from '../components/ui';

/**
 * Copy helper for every channel in copy mode: Meetup, Instagram, Facebook and
 * also WordPress or the wiki when they fell back to copy (no credentials).
 */
const TITLES: Record<ChannelId, string> = {
  meetup: 'Meetup-Kopierhilfe',
  instagram: 'Instagram-Kopiervorlage',
  facebook: 'Facebook-Kopiervorlage',
  wordpress: 'Website-Kopiervorlage',
  wiki: 'Wiki-Kopiervorlage',
};

function channelParam(raw: string | undefined): ChannelId {
  if (!CHANNELS.includes(raw as ChannelId))
    throw new Response('Nicht gefunden', { status: 404 });
  return raw as ChannelId;
}

export async function loader({ request, params }: LoaderFunctionArgs) {
  const user = await requireUser(request, ['medienteam']);
  const channel = channelParam(params['channel']);
  const id = Number(params['id']);
  if (!isDbId(id)) throw new Response('Nicht gefunden', { status: 404 });
  const view = await loadPostView(id);
  return {
    user: { username: user.username, roles: user.roles },
    view,
    channel,
  };
}

export async function action({ request, params }: ActionFunctionArgs) {
  const user = await requireUser(request, ['medienteam']);
  const deps = await getDeps();
  const id = Number(params['id']);
  const channel = channelParam(params['channel']);
  if (!isDbId(id)) throw new Response('Nicht gefunden', { status: 404 });
  const parsed = parseForm(
    copyActionSchema,
    formFields(await request.formData()),
  );
  if (!parsed.success) return { error: parsed.error };
  // Only copy channels are handled here; auto channels are published (or
  // retried) on the post page, so a crafted POST cannot skip them.
  const row = await getChannel(deps.db, id, channel);
  if (!row || row.mode !== 'copy')
    return { error: `${CHANNEL_NAMES[channel]} ist kein Kopier-Kanal.` };
  try {
    const author = `@${(await getPost(deps.db, id)).authorUsername}`;
    if (parsed.data.intent === 'skip') {
      await skipChannel(deps, id, channel, user.username);
      return {
        ok: `${CHANNEL_NAMES[channel]} ausgelassen. ${author} wird nicht informiert.`,
      };
    }
    await setChannelLink(deps, id, channel, parsed.data.url, user.username);
    return {
      ok: `Link gespeichert. Er steht auf der Karte in #medienteam und geht an ${author}.`,
    };
  } catch (e) {
    return { error: actionError(e) };
  }
}

export default function CopyHelper() {
  const { user, view, channel } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const nav = useNavigation();
  const busy = (intent: string) =>
    nav.state === 'submitting' && nav.formData?.get('intent') === intent;
  const ch = view.channels.find((c) => c.channel === channel);
  const format = COPY_IMAGE_FORMAT[channel];
  const others = view.channels.filter((c) => c.mode === 'copy');
  const back = { to: `/redaktion/${view.post.id}`, label: view.post.title };
  if (!ch || ch.mode !== 'copy') {
    return (
      <Shell user={user}>
        <PageHeader title={TITLES[channel]} back={back} />
        <Notice status="default">
          {!ch || ch.mode === 'off'
            ? 'Dieser Kanal ist für den Beitrag aus.'
            : 'Dieser Kanal wird automatisch veröffentlicht. Den Stand siehst du auf der Beitragsseite.'}
        </Notice>
      </Shell>
    );
  }
  const done = ch.status === 'erledigt' || ch.status === 'uebersprungen';
  // Links and skips are refused before approval (workflow rule).
  const approved =
    view.post.status === 'geplant' || view.post.status === 'online';
  const linkedAt = ch.linkedAt
    ? new Date(ch.linkedAt).toLocaleTimeString('de-DE', {
        timeZone: 'Europe/Berlin',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';
  return (
    <Shell user={user}>
      <PageHeader
        title={TITLES[channel]}
        back={back}
        status={<ChannelStatus status={ch.status} channel={ch.channel} />}
      >
        {others.length > 1 && (
          <nav aria-label="Kopier-Kanäle" className="flex flex-wrap gap-1">
            {others.map((o) => (
              <NavLink
                key={o.channel}
                to={`/redaktion/${view.post.id}/${o.channel}`}
                className={({ isActive }) =>
                  `inline-flex min-h-10 items-center rounded-full px-3 text-meta font-medium md:min-h-9 ${
                    isActive
                      ? 'bg-accent/10 text-accent-text'
                      : 'text-muted hover:bg-default hover:text-foreground'
                  }`
                }
              >
                {o.name}
              </NavLink>
            ))}
          </nav>
        )}
      </PageHeader>

      <Section
        title="1. Felder kopieren"
        description={
          channel === 'meetup'
            ? 'Nichts wird automatisch gepostet – du legst das Event selbst an. Tipp: In Meetup „Event kopieren“ beim letzten ähnlichen Event wählen, dann nur die Felder unten ersetzen.'
            : `Nichts wird automatisch gepostet – du postest selbst auf ${CHANNEL_NAMES[channel]}.`
        }
        actions={
          channel === 'meetup' ? (
            <a
              className="button button--secondary inline-flex items-center"
              href={view.meetupGroupUrl}
              target="_blank"
              rel="noreferrer"
            >
              Meetup öffnen ↗
            </a>
          ) : undefined
        }
      >
        <CopyFields fields={ch.copyFields} />
        <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-2 rounded-xl border border-border p-3 sm:grid-cols-[8rem_minmax(0,1fr)_auto]">
          <b className="text-sm">Bild</b>
          <img
            src={bannerSrc(view.post.id, format, view.bannerIds[format])}
            alt={`Banner ${format}`}
            className="w-32 rounded-lg"
          />
          <a
            href={bannerSrc(view.post.id, format, view.bannerIds[format], true)}
            className="button button--secondary button--sm inline-flex items-center"
          >
            Bild herunterladen
          </a>
        </div>
      </Section>

      <Section
        id="link"
        title="2. Link eintragen"
        description={`Der Link erscheint auf der Karte in #medienteam und geht an @${view.post.authorUsername}.`}
        className="border border-accent/40"
      >
        {ch.url && (
          <a
            href={ch.url}
            className="pm-link font-semibold"
            target="_blank"
            rel="noreferrer"
          >
            {ch.url}
          </a>
        )}
        {channel === 'meetup' &&
          ch.status === 'erledigt' &&
          ch.linkedVia === 'ical' && (
            <span className="text-meta text-muted">
              Im iCal-Feed von Meetup erkannt (Titel + Datum passen) ·{' '}
              {linkedAt}
            </span>
          )}
        {channel === 'meetup' && ch.status === 'kopieren' && (
          <span className="text-meta text-muted">
            Postomat erkennt das Event automatisch im Meetup-iCal-Feed, sobald
            du es angelegt hast – oder trag den Link selbst ein.
          </span>
        )}
        {!approved ? (
          <Notice status="default">
            Link eintragen und Auslassen gehen erst nach der Freigabe.
          </Notice>
        ) : ch.status === 'uebersprungen' ? null : done ? (
          <details className="text-sm">
            {/* py-2.5: 40px touch target */}
            <summary className="cursor-pointer py-2.5 text-muted">
              Link ändern
            </summary>
            <div className="pt-2">
              <LinkForm
                channel={channel}
                pending={busy('link')}
                defaultValue={ch.url ?? ''}
              />
            </div>
          </details>
        ) : (
          <div className="grid gap-3">
            <LinkForm channel={channel} pending={busy('link')} />
            <Form method="post" className="border-t border-border pt-3">
              <input type="hidden" name="intent" value="skip" />
              <PendingButton
                type="submit"
                size="sm"
                variant="tertiary"
                isPending={busy('skip')}
              >
                {CHANNEL_NAMES[channel]} auslassen
              </PendingButton>
              <p className="mt-1 text-meta text-muted">
                Der Kanal gilt als erledigt, ohne Post. @
                {view.post.authorUsername} wird nicht informiert.
              </p>
            </Form>
          </div>
        )}
        <ActionResultNotice result={result} />
      </Section>
    </Shell>
  );
}

function LinkForm({
  channel,
  pending,
  defaultValue,
}: {
  channel: ChannelId;
  pending: boolean;
  defaultValue?: string;
}) {
  return (
    <Form method="post" className="flex flex-wrap gap-2">
      <input type="hidden" name="intent" value="link" />
      <label htmlFor="url" className="sr-only">
        Link
      </label>
      <input
        id="url"
        name="url"
        type="url"
        required
        defaultValue={defaultValue}
        placeholder={
          channel === 'meetup'
            ? 'Link zum Meetup-Event einfügen'
            : `Link zum ${CHANNEL_NAMES[channel]}-Post einfügen`
        }
        className="pm-input flex-1 basis-56"
      />
      <PendingButton
        type="submit"
        size="sm"
        variant="primary"
        isPending={pending}
      >
        Link speichern
      </PendingButton>
    </Form>
  );
}
