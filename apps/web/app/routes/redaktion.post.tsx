import { useEffect, useRef, useState } from 'react';
import {
  Form,
  Link,
  useActionData,
  useLoaderData,
  useNavigation,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
} from 'react-router';
import { Button, Tabs, TextArea } from '@heroui/react';
import {
  BANNER_COLORS,
  CONSENT_LABELS,
  CONSENTS,
  isEditable,
  type BannerColor,
} from '@postomat/core';
import { THREAD } from '@postomat/templates';
import {
  approvePost,
  askMember,
  discardPost,
  editChannelText,
  getChannels,
  isDbId,
  editFacts,
  requestChange,
  resolveSuggestedFacts,
  resubmit,
  retryChannel,
  retryTexts,
  setBannerColor,
  renderBanners,
  getPost,
  setChannelLink,
  setMeetupCategory,
  setPhotoConsent,
  skipChannel,
} from '@postomat/workflow';
import { requireUser } from '../server/auth.server';
import { actionError, approvedText } from '../server/errors';
import { getDeps } from '../server/deps.server';
import { formFields, parseForm, postActionSchema } from '../server/forms';
import { loadPostView, type ChannelView } from '../server/views.server';
import { Shell } from '../components/shell';
import {
  ChannelStatus,
  CheckItem,
  ModeTape,
  StatusTape,
} from '../components/status';
import { ChannelPreviews } from '../components/previews';
import { bannerSrc } from '../urls';
import {
  decisionKeys,
  formVisible,
  isOpen,
  resultSlot,
} from '../components/result-slot';
import {
  ActionResultNotice,
  Notice,
  PageHeader,
  Quote,
  Section,
  type ActionResult,
  PendingButton,
} from '../components/ui';

const SWATCH: Record<BannerColor, [string, string]> = {
  mint: ['#8ff0cf', 'Mint'],
  blau: ['#3d7fc4', 'Blau'],
  rot: ['#b8322b', 'Rot'],
  hellblau: ['#a9cdea', 'Hellblau'],
};

export async function loader({ request, params }: LoaderFunctionArgs) {
  const user = await requireUser(request, ['medienteam']);
  const id = Number(params['id']);
  if (!isDbId(id)) throw new Response('Nicht gefunden', { status: 404 });
  return {
    user: { username: user.username, roles: user.roles },
    view: await loadPostView(id),
  };
}

export async function action({ request, params }: ActionFunctionArgs) {
  const user = await requireUser(request, ['medienteam']);
  const deps = await getDeps();
  const id = Number(params['id']);
  if (!isDbId(id)) throw new Response('Nicht gefunden', { status: 404 });
  const parsed = parseForm(
    postActionSchema,
    formFields(await request.formData()),
  );
  if (!parsed.success) return { error: parsed.error };
  const a = parsed.data;
  try {
    switch (a.intent) {
      case 'save_text': {
        const fields: Record<string, string> = {};
        for (const k of ['hashtags', 'title', 'titleEn'] as const)
          if (a[k] !== undefined) fields[k] = a[k];
        await editChannelText(
          deps,
          id,
          a.channel,
          // a field that was not sent stays unchanged
          { textDe: a.textDe, textEn: a.textEn, fields },
          user.username,
        );
        return { ok: 'Gespeichert.' };
      }
      case 'banner_color':
        await setBannerColor(deps, id, a.color, user.username);
        // An explicit editor action: render right away (~0.3 s) so the
        // preview after this request already shows the new colour. The
        // queued worker job then finds the banner current and skips.
        await renderBanners(deps, await getPost(deps.db, id));
        return { ok: 'Banner-Farbe gespeichert.' };
      case 'meetup_category':
        await setMeetupCategory(deps, id, a.category, user.username);
        return { ok: 'Meetup-Kategorie gespeichert.' };
      case 'consent':
        await setPhotoConsent(deps, id, a.photoId, a.consent, user.username);
        return { ok: 'Einwilligung gespeichert.' };
      case 'facts':
        await editFacts(
          deps,
          id,
          { endTime: a.endTime, isWorkshop: a.isWorkshop },
          user.username,
        );
        return { ok: 'Angaben gespeichert.' };
      case 'approve': {
        // The version the reviewer saw; a newer version on the server makes
        // the approval "outdated" instead of approving unseen text.
        const d = await approvePost(deps, {
          postId: id,
          approverUsername: user.username,
          approverIsMedienteam: true,
          version: a.version,
          reviewStamp: a.reviewStamp,
          via: 'web',
        });
        if (d.kind === 'approve') {
          const auto = (await getChannels(deps.db, id))
            .filter((c) => c.mode === 'auto')
            .map((c) => c.channel);
          return { ok: approvedText(auto) };
        }
        if (d.kind === 'self_approval') return { error: THREAD.selfApproval };
        if (d.kind === 'blocked')
          return {
            error: `Freigabe nicht möglich: ${d.failures.map((f) => f.label).join(' · ')}`,
          };
        if (d.kind === 'outdated_version')
          return {
            error: `${THREAD.outdated} Die Seite zeigt eine ältere Version – bitte neu laden.`,
          };
        return { error: 'Der Beitrag kann gerade nicht freigegeben werden.' };
      }
      case 'request_change':
        await requestChange(deps, id, user.username, a.comment, {
          via: 'web',
        });
        return { ok: 'Änderung angefragt.' };
      case 'resubmit':
        await resubmit(deps, id, user.username);
        return { ok: 'Neue Version zur Freigabe gestellt.' };
      case 'discard':
        await discardPost(deps, id, user.username);
        return { ok: 'Verworfen.' };
      case 'ask':
        await askMember(deps, id, a.question, user.username);
        return { ok: 'Rückfrage ist unterwegs.' };
      case 'retry':
        await retryChannel(deps, id, a.channel, user.username);
        return { ok: 'Wird erneut versucht …' };
      case 'retry_texts':
        await retryTexts(deps, id, user.username);
        return { ok: 'Texte werden neu erstellt …' };
      case 'suggestion':
        await resolveSuggestedFacts(deps, id, a.apply, user.username);
        return {
          ok: a.apply ? 'Änderungen übernommen.' : 'Vorschlag verworfen.',
        };
      case 'link':
        await setChannelLink(deps, id, a.channel, a.url, user.username);
        return { ok: 'Link eingetragen.' };
      case 'skip':
        await skipChannel(deps, id, a.channel, user.username);
        return { ok: 'Übersprungen.' };
    }
  } catch (e) {
    return { error: actionError(e) };
  }
}

type Lang = 'de' | 'en' | 'both';

/**
 * Remembers which form (intent + channel/photo) was sent last, so the result
 * of an action shows next to the button that produced it.
 */
function useLastAction(): string | null {
  const nav = useNavigation();
  const [last, setLast] = useState<string | null>(null);
  useEffect(() => {
    if (nav.state === 'submitting' && nav.formData)
      setLast(actionKey(nav.formData));
  }, [nav.state, nav.formData]);
  return last;
}

function actionKey(fd: FormData): string {
  const intent = String(fd.get('intent') ?? '');
  const sub = fd.get('channel') ?? fd.get('photoId');
  return sub ? `${intent}:${String(sub)}` : intent;
}

/** Result notice for the given action keys (shown where they were sent). */
function ResultFor({
  keys,
  last,
  result,
}: {
  keys: string[];
  last: string | null;
  result: ActionResult;
}) {
  const nav = useNavigation();
  // While the next action is being sent, the previous result is stale.
  if (nav.state === 'submitting') return null;
  if (!last || !keys.includes(last)) return null;
  return <ActionResultNotice result={result} />;
}

function ChannelEditor({
  ch,
  editable,
  lang,
  last,
  result,
}: {
  ch: ChannelView;
  editable: boolean;
  lang: Lang;
  last: string | null;
  result: ActionResult;
}) {
  const nav = useNavigation();
  const saving =
    nav.state === 'submitting' &&
    nav.formData?.get('intent') === 'save_text' &&
    nav.formData?.get('channel') === ch.channel;
  const wikiOnlyDe = ch.channel === 'wiki';
  const showDe = lang !== 'en' || wikiOnlyDe;
  const showEn = lang !== 'de' && !wikiOnlyDe;
  return (
    <Form method="post" className="grid gap-3">
      <input type="hidden" name="intent" value="save_text" />
      <input type="hidden" name="channel" value={ch.channel} />
      {'title' in ch.fields && (
        <label className="grid gap-1 text-sm font-medium">
          Titel
          <input
            name="title"
            defaultValue={ch.fields['title']}
            disabled={!editable}
            className="pm-input font-normal"
          />
        </label>
      )}
      {wikiOnlyDe && lang !== 'de' && (
        <p className="text-meta text-muted">Wiki ist nur Deutsch.</p>
      )}
      <div className={`grid gap-3 ${showDe && showEn ? 'lg:grid-cols-2' : ''}`}>
        <label
          className={`grid gap-1 text-sm font-medium ${showDe ? '' : 'hidden'}`}
        >
          Deutsch
          <TextArea
            name="textDe"
            defaultValue={ch.textDe}
            rows={12}
            disabled={!editable}
            className="w-full font-mono text-sm font-normal"
          />
        </label>
        <label
          className={`grid gap-1 text-sm font-medium ${showEn ? '' : 'hidden'}`}
        >
          English
          <TextArea
            name="textEn"
            defaultValue={ch.textEn}
            rows={12}
            disabled={!editable}
            className="w-full font-mono text-sm font-normal"
          />
        </label>
      </div>
      {'hashtags' in ch.fields && (
        <label className="grid gap-1 text-sm font-medium">
          Hashtags
          <input
            name="hashtags"
            defaultValue={ch.fields['hashtags']}
            disabled={!editable}
            className="pm-input font-normal"
          />
        </label>
      )}
      {editable && (
        <div>
          <PendingButton type="submit" variant="primary" isPending={saving}>
            {ch.name}-Text speichern
          </PendingButton>
        </div>
      )}
      <ResultFor
        keys={[`save_text:${ch.channel}`]}
        last={last}
        result={result}
      />
    </Form>
  );
}

function ChannelStatusRows({
  view,
  last,
  result,
}: {
  view: ReturnType<typeof useLoaderData<typeof loader>>['view'];
  last: string | null;
  result: ActionResult;
}) {
  const busy = useBusy();
  const cats = (slugs: string[]) =>
    slugs.map((c) => c.charAt(0).toUpperCase() + c.slice(1));
  const wpCats = [
    ...cats(view.wordpressCategories.event),
    ...(view.post.facts.isWorkshop
      ? cats(view.wordpressCategories.workshop)
      : []),
  ];
  return (
    <ul className="grid gap-2">
      {view.channels
        .filter((c) => c.mode !== 'off')
        .map((c) => (
          <li
            key={c.channel}
            className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-xl border border-border p-3 sm:grid-cols-[7rem_minmax(0,1fr)_auto] sm:items-center"
          >
            <b>{c.name}</b>
            <span className="min-w-0 text-meta text-muted [overflow-wrap:anywhere]">
              {c.url ? (
                <a
                  href={c.url}
                  className="pm-link"
                  target="_blank"
                  rel="noreferrer"
                >
                  {c.url}
                </a>
              ) : c.status === 'kopieren' ? (
                c.channel === 'meetup' ? (
                  'Warte auf das Event im iCal-Feed …'
                ) : (
                  'Kopiervorlage – Link nach dem Posten eintragen'
                )
              ) : (
                <span className={c.error ? 'text-danger-text' : ''}>
                  {c.error ?? ''}
                </span>
              )}
              {c.channel === 'wordpress' && c.status === 'veroeffentlicht'
                ? ` · ${wpCats.length > 1 ? 'Kategorien' : 'Kategorie'} ${wpCats.join(' + ')} · DE + EN`
                : ''}
              {c.channel === 'meetup' && c.linkedVia === 'ical'
                ? ' · im iCal-Feed erkannt'
                : ''}
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <ChannelStatus status={c.status} channel={c.channel} />
              {c.status === 'fehler' && (
                <Form method="post">
                  <input type="hidden" name="intent" value="retry" />
                  <input type="hidden" name="channel" value={c.channel} />
                  <PendingButton
                    type="submit"
                    size="sm"
                    variant="secondary"
                    isPending={busy('retry', c.channel)}
                  >
                    Erneut versuchen
                  </PendingButton>
                </Form>
              )}
              {c.mode === 'copy' &&
                (c.status === 'kopieren' || c.status === 'erledigt') && (
                  <Link
                    to={`/redaktion/${view.post.id}/${c.channel}`}
                    className={`button button--sm inline-flex items-center ${
                      c.status === 'kopieren'
                        ? 'button--secondary'
                        : 'button--ghost'
                    }`}
                  >
                    Kopierhilfe
                  </Link>
                )}
            </span>
            <div className="sm:col-span-3 empty:hidden">
              <ResultFor
                keys={[`retry:${c.channel}`]}
                last={last}
                result={result}
              />
            </div>
          </li>
        ))}
    </ul>
  );
}

export default function RedaktionPost() {
  const { user, view } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const [lang, setLang] = useState<Lang>('de');
  const busy = useBusy();
  const nav = useNavigation();
  const last = useLastAction();
  const p = view.post;
  // Clear the Rückfrage field once it was sent successfully.
  const askForm = useRef<HTMLFormElement>(null);
  const asking = useRef(false);
  useEffect(() => {
    if (busy('ask')) asking.current = true;
    else if (nav.state === 'idle' && asking.current) {
      asking.current = false;
      if (result && 'ok' in result) askForm.current?.reset();
    }
  });
  const editable = isEditable(p.status);
  const approvedPhase = p.status === 'geplant' || p.status === 'online';
  const open = isOpen(p.status);
  const active = view.channels.filter((c) => c.mode !== 'off');
  // The category can change until the Meetup event is linked or skipped.
  const meetupCh = active.find((c) => c.channel === 'meetup');
  const categoryEditable =
    !!meetupCh && (editable || meetupCh.status === 'kopieren');
  const isAuthor = p.authorUsername === user.username;
  const failedChecks = view.checks.filter((c) => !c.ok).length;
  // Results whose form vanished with the status change go to the decision card.
  const formKeys = (keys: string[]) =>
    keys.filter((k) => resultSlot(k, p.status) === 'form');

  return (
    <Shell user={user} wide>
      <PageHeader
        back={{ to: '/redaktion', label: 'Redaktion' }}
        title={p.title}
        meta={`${p.factsLine} · von @${p.authorUsername} · v${p.version}`}
        status={<StatusTape status={p.status} version={p.version} size="lg" />}
      />
      {/* Without JavaScript the result cannot be placed next to its form. */}
      {!last && <ActionResultNotice result={result} />}

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 md:grid-cols-[minmax(0,1fr)_18rem] lg:grid-cols-[minmax(0,1fr)_22rem]">
        {/* On a phone the decision comes first (people arrive from the card link). */}
        <aside
          aria-label="Freigabe und Status"
          // Sticky + scrollable on desktop: keyboard users must reach it too.
          tabIndex={0}
          className="order-first grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4 md:sticky md:top-20 md:order-last md:max-h-[calc(100vh-6rem)] md:overflow-y-auto md:pb-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus rounded-3xl"
        >
          <Section
            id="entscheidung"
            title={
              approvedPhase
                ? 'Freigegeben'
                : p.status === 'verworfen'
                  ? 'Verworfen'
                  : 'Freigabe'
            }
            className={
              p.status === 'zur_freigabe' || p.status === 'aenderung_gewuenscht'
                ? 'border border-accent/40'
                : ''
            }
          >
            {p.status === 'zur_freigabe' && (
              <Form method="post">
                <input type="hidden" name="intent" value="approve" />
                <input type="hidden" name="version" value={p.version} />
                <input
                  type="hidden"
                  name="reviewStamp"
                  value={p.reviewStamp ?? ''}
                />
                <PendingButton
                  type="submit"
                  variant="primary"
                  size="lg"
                  fullWidth
                  isDisabled={isAuthor || nav.state !== 'idle'}
                  isPending={busy('approve')}
                >
                  Freigeben
                </PendingButton>
              </Form>
            )}
            {p.status === 'aenderung_gewuenscht' && (
              <Form method="post">
                <input type="hidden" name="intent" value="resubmit" />
                <PendingButton
                  type="submit"
                  variant="primary"
                  size="lg"
                  fullWidth
                  isPending={busy('resubmit')}
                  isDisabled={nav.state !== 'idle'}
                >
                  Erneut zur Freigabe (v{p.version + 1})
                </PendingButton>
              </Form>
            )}
            <ResultFor
              keys={['approve', 'resubmit', ...decisionKeys(p.status)]}
              last={last}
              result={result}
            />
            {formVisible('request_change', p.status) && (
              <Form
                method="post"
                className="grid gap-2 border-t border-border pt-3"
              >
                <input type="hidden" name="intent" value="request_change" />
                <label htmlFor="comment" className="text-sm font-medium">
                  Änderung wünschen
                </label>
                <TextArea
                  id="comment"
                  name="comment"
                  rows={2}
                  placeholder="Was soll sich ändern? (optional)"
                  className="w-full"
                />
                <PendingButton
                  type="submit"
                  variant="secondary"
                  fullWidth
                  isPending={busy('request_change')}
                  isDisabled={nav.state !== 'idle'}
                >
                  Änderung anfragen
                </PendingButton>
                <ResultFor
                  keys={formKeys(['request_change'])}
                  last={last}
                  result={result}
                />
              </Form>
            )}
            <div className="grid gap-1 border-t border-border pt-3">
              <h3 className="pm-eyebrow">
                Automatische Checks
                {view.checks.length > 0 && (
                  <span className="font-normal normal-case">
                    {' '}
                    · {view.checks.length - failedChecks} von{' '}
                    {view.checks.length} ok
                  </span>
                )}
              </h3>
              <ul className="grid gap-1 text-sm">
                {view.checks.map((c) => (
                  <CheckItem key={c.id} check={c} />
                ))}
                {isAuthor && (
                  <CheckItem
                    check={{
                      ok: false,
                      level: 'block',
                      label: 'Eigener Beitrag – jemand anderes muss freigeben',
                    }}
                  />
                )}
              </ul>
            </div>
          </Section>

          {formVisible('ask', p.status) && (
            <Section
              id="rueckfrage"
              title="Rückfrage ans Mitglied"
              description="Kommt per Matrix-DM."
            >
              {p.pendingQuestion && (
                <Quote label="Offene Rückfrage">{p.pendingQuestion}</Quote>
              )}
              <Form method="post" className="grid gap-2" ref={askForm}>
                <input type="hidden" name="intent" value="ask" />
                <TextArea
                  name="question"
                  rows={2}
                  placeholder={`Frage an @${p.authorUsername} (kommt per Matrix-DM)`}
                  aria-label="Rückfrage"
                  className="w-full"
                />
                <PendingButton
                  type="submit"
                  variant="outline"
                  fullWidth
                  isPending={busy('ask')}
                  isDisabled={nav.state !== 'idle'}
                >
                  Rückfrage ans Mitglied
                </PendingButton>
                <ResultFor
                  keys={formKeys(['ask'])}
                  last={last}
                  result={result}
                />
              </Form>
            </Section>
          )}

          <Section id="verlauf" title="Verlauf">
            <ol className="grid gap-2 text-sm">
              {view.history.map((h) => (
                <li key={h.id} className="grid">
                  <span>
                    <b>@{h.actor}</b> {h.message}
                  </span>
                  <time dateTime={h.at} className="text-meta text-muted">
                    {new Date(h.at).toLocaleString('de-DE', {
                      timeZone: 'Europe/Berlin',
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </time>
                </li>
              ))}
            </ol>
          </Section>
        </aside>

        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-6">
          {(p.note || (p.pendingQuestion && !open)) && (
            <div className="grid gap-2">
              {p.note && (
                <Quote label={`Notiz von @${p.authorUsername}`}>{p.note}</Quote>
              )}
              {p.pendingQuestion && !open && (
                <Quote label="Offene Rückfrage">{p.pendingQuestion}</Quote>
              )}
            </div>
          )}
          {p.textsError && (
            <Notice
              status="danger"
              action={
                editable && (
                  <Form method="post">
                    <input type="hidden" name="intent" value="retry_texts" />
                    <PendingButton
                      type="submit"
                      size="sm"
                      variant="outline"
                      isPending={busy('retry_texts')}
                    >
                      Erneut versuchen
                    </PendingButton>
                  </Form>
                )
              }
            >
              Texte konnten nicht erstellt werden (KI nicht erreichbar).
            </Notice>
          )}
          {p.textsOutdated && editable && (
            <Notice
              status="warning"
              action={
                <Form method="post">
                  <input type="hidden" name="intent" value="retry_texts" />
                  <PendingButton
                    type="submit"
                    size="sm"
                    variant="outline"
                    isPending={busy('retry_texts')}
                  >
                    Jetzt neu erstellen
                  </PendingButton>
                </Form>
              }
            >
              Die Texte werden an die geänderten Angaben angepasst. Lade die
              Seite gleich neu.
            </Notice>
          )}
          <ResultFor keys={['retry_texts']} last={last} result={result} />

          {p.suggestedFacts && editable && (
            <Section
              id="vorschlag"
              title={`Vorschlag aus der Antwort von @${p.authorUsername}`}
              className="border border-warning/60"
            >
              <ul className="list-inside list-disc text-body">
                {p.suggestedFacts.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <Form method="post" className="flex flex-wrap gap-2">
                <input type="hidden" name="intent" value="suggestion" />
                <PendingButton
                  type="submit"
                  size="sm"
                  variant="primary"
                  name="apply"
                  value="yes"
                  isPending={busy('suggestion', 'yes', 'apply')}
                  isDisabled={nav.state !== 'idle'}
                >
                  Übernehmen
                </PendingButton>
                <PendingButton
                  type="submit"
                  size="sm"
                  variant="tertiary"
                  name="apply"
                  value="no"
                  isPending={busy('suggestion', 'no', 'apply')}
                  isDisabled={nav.state !== 'idle'}
                >
                  Verwerfen
                </PendingButton>
              </Form>
            </Section>
          )}
          <ResultFor keys={['suggestion']} last={last} result={result} />

          {approvedPhase && (
            <Section id="kanaele" title="Status der Kanäle">
              <ChannelStatusRows view={view} last={last} result={result} />
            </Section>
          )}

          <Section
            id="texte"
            title="Texte"
            description={
              editable
                ? 'Pro Kanal bearbeiten und speichern.'
                : 'Nach der Freigabe nicht mehr änderbar.'
            }
            actions={
              <div
                className="flex flex-wrap gap-1"
                role="group"
                aria-label="Sprache"
              >
                {(
                  [
                    ['de', 'DE'],
                    ['en', 'EN'],
                    ['both', 'DE + EN nebeneinander'],
                  ] as const
                ).map(([k, label]) => (
                  <Button
                    key={k}
                    size="sm"
                    variant={lang === k ? 'secondary' : 'ghost'}
                    aria-pressed={lang === k}
                    onPress={() => setLang(k)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            }
          >
            <Tabs className="w-full min-w-0">
              <Tabs.ListContainer className="overflow-x-auto">
                <Tabs.List aria-label="Kanäle">
                  {active.map((c) => (
                    <Tabs.Tab key={c.channel} id={c.channel}>
                      <span className="flex items-center gap-1">
                        {c.name} <ModeTape mode={c.mode} />
                      </span>
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  ))}
                </Tabs.List>
              </Tabs.ListContainer>
              {active.map((c) => (
                <Tabs.Panel key={c.channel} id={c.channel} className="pt-3">
                  <ChannelEditor
                    ch={c}
                    editable={editable}
                    lang={lang}
                    last={last}
                    result={result}
                  />
                </Tabs.Panel>
              ))}
            </Tabs>
          </Section>

          <Section
            id="bild"
            title="Banner und Fotos"
            actions={
              <div className="flex flex-wrap gap-2">
                <a
                  href={bannerSrc(p.id, '4x5', view.bannerIds['4x5'], true)}
                  className="button button--ghost button--sm inline-flex items-center"
                >
                  4:5 laden
                </a>
                <a
                  href={bannerSrc(p.id, '16x9', view.bannerIds['16x9'], true)}
                  className="button button--ghost button--sm inline-flex items-center"
                >
                  16:9 laden
                </a>
              </div>
            }
          >
            <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
              {view.hasBanner ? (
                <img
                  src={bannerSrc(p.id, '4x5', view.bannerIds['4x5'])}
                  alt="Banner"
                  className="w-40 rounded-lg"
                />
              ) : (
                <span
                  aria-hidden
                  className="aspect-[4/5] w-40 rounded-lg bg-default"
                />
              )}
              <div className="grid min-w-0 content-start gap-4">
                <div className="grid gap-2">
                  <span className="text-sm font-medium" id="swatch-label">
                    Bild-Vorlage
                  </span>
                  <div
                    className="flex flex-wrap gap-2"
                    role="group"
                    aria-labelledby="swatch-label"
                  >
                    {BANNER_COLORS.map((c) => (
                      <Form method="post" key={c}>
                        <input
                          type="hidden"
                          name="intent"
                          value="banner_color"
                        />
                        <input type="hidden" name="color" value={c} />
                        <button
                          type="submit"
                          aria-label={SWATCH[c][1]}
                          aria-pressed={p.bannerColor === c}
                          title={SWATCH[c][1]}
                          className={`pm-swatch h-10 w-10 cursor-pointer rounded-full border-2 disabled:cursor-not-allowed disabled:opacity-50 ${
                            p.bannerColor === c
                              ? 'border-foreground ring-2 ring-surface ring-inset'
                              : 'border-border'
                          }`}
                          style={{ background: SWATCH[c][0] }}
                          disabled={!editable || busy('banner_color')}
                        />
                      </Form>
                    ))}
                  </div>
                  <ResultFor
                    keys={['banner_color']}
                    last={last}
                    result={result}
                  />
                </div>
                {view.photos.map((ph) => (
                  <Form
                    method="post"
                    key={ph.id}
                    className="grid gap-2 border-t border-border pt-3"
                  >
                    <input type="hidden" name="intent" value="consent" />
                    <input type="hidden" name="photoId" value={ph.id} />
                    <div className="flex flex-wrap items-end gap-3">
                      <img
                        src={`/foto/${ph.id}`}
                        alt="Foto"
                        className="h-14 w-14 rounded-lg object-cover"
                      />
                      <label
                        htmlFor={`consent-${ph.id}`}
                        className="grid min-w-0 flex-1 basis-40 gap-1 text-sm font-medium"
                      >
                        Foto-Einwilligung
                        <select
                          id={`consent-${ph.id}`}
                          name="consent"
                          defaultValue={ph.consent}
                          disabled={!editable}
                          className="pm-input font-normal"
                        >
                          {CONSENTS.map((c) => (
                            <option key={c} value={c}>
                              {CONSENT_LABELS[c]}
                            </option>
                          ))}
                        </select>
                      </label>
                      {editable && (
                        <PendingButton
                          type="submit"
                          variant="secondary"
                          isPending={busy('consent', String(ph.id), 'photoId')}
                        >
                          Speichern
                        </PendingButton>
                      )}
                    </div>
                    <ResultFor
                      keys={[`consent:${ph.id}`]}
                      last={last}
                      result={result}
                    />
                  </Form>
                ))}
              </div>
            </div>
          </Section>

          {(meetupCh || (p.type === 'event' && editable)) && (
            <Section id="angaben" title="Angaben">
              {meetupCh && (
                <Form method="post" className="grid gap-2">
                  <input type="hidden" name="intent" value="meetup_category" />
                  <div className="flex flex-wrap items-end gap-3">
                    <label
                      htmlFor="mcat"
                      className="grid min-w-0 flex-1 basis-48 gap-1 text-sm font-medium"
                    >
                      Meetup-Kategorie
                      <select
                        id="mcat"
                        name="category"
                        defaultValue={p.meetupCategory ?? ''}
                        disabled={!categoryEditable}
                        className="pm-input font-normal"
                      >
                        <option value="">– bitte wählen –</option>
                        {view.meetupCategories.map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                      </select>
                    </label>
                    {categoryEditable && (
                      <PendingButton
                        type="submit"
                        variant="secondary"
                        isPending={busy('meetup_category')}
                      >
                        Speichern
                      </PendingButton>
                    )}
                  </div>
                  <ResultFor
                    keys={['meetup_category']}
                    last={last}
                    result={result}
                  />
                </Form>
              )}
              {p.type === 'event' && editable && (
                <Form
                  method="post"
                  className={`grid gap-2 ${meetupCh ? 'border-t border-border pt-3' : ''}`}
                >
                  <input type="hidden" name="intent" value="facts" />
                  <div className="flex flex-wrap items-end gap-3">
                    <label
                      htmlFor="endTime"
                      className="grid gap-1 text-sm font-medium"
                    >
                      Ende
                      <input
                        id="endTime"
                        name="endTime"
                        type="time"
                        defaultValue={p.facts.endTime ?? ''}
                        className="pm-input w-36 font-normal"
                      />
                    </label>
                    <label className="flex min-h-10 items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        name="isWorkshop"
                        defaultChecked={!!p.facts.isWorkshop}
                        className="h-4 w-4 accent-accent"
                      />
                      Workshop (Kategorie „Workshops“)
                    </label>
                    <PendingButton
                      type="submit"
                      variant="secondary"
                      isPending={busy('facts')}
                    >
                      Speichern
                    </PendingButton>
                  </div>
                  <ResultFor keys={['facts']} last={last} result={result} />
                </Form>
              )}
            </Section>
          )}

          <Section
            id="vorschau"
            title="Vorschau"
            description="So erscheint der Beitrag in den Kanälen."
          >
            <ChannelPreviews view={view} />
          </Section>

          {formVisible('discard', p.status) && (
            <Section
              id="gefahr"
              title="Gefahrenzone"
              tone="danger"
              description="Verworfene Beiträge werden nicht veröffentlicht."
            >
              <Form
                method="post"
                onSubmit={(e) =>
                  !window.confirm('Beitrag wirklich verwerfen?') &&
                  e.preventDefault()
                }
              >
                <input type="hidden" name="intent" value="discard" />
                <PendingButton
                  type="submit"
                  variant="danger"
                  isPending={busy('discard')}
                  isDisabled={nav.state !== 'idle'}
                >
                  Verwerfen
                </PendingButton>
              </Form>
              <ResultFor
                keys={formKeys(['discard'])}
                last={last}
                result={result}
              />
            </Section>
          )}
        </div>
      </div>
    </Shell>
  );
}

/** True while the form with this intent (and optional field value) is being sent. */
function useBusy() {
  const nav = useNavigation();
  return (intent: string, value?: string, field = 'channel') =>
    nav.state === 'submitting' &&
    nav.formData?.get('intent') === intent &&
    (value === undefined || nav.formData?.get(field) === value);
}
