import {
  Form,
  redirect,
  useActionData,
  useLoaderData,
  useNavigation,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
} from 'react-router';
import { TextArea } from '@heroui/react';
import { conversations, eq } from '@postomat/db';
import { DM } from '@postomat/templates';
import { submitPost } from '@postomat/workflow';
import { requirePostAccess } from '../server/access.server';
import { actionError } from '../server/errors';
import { getDeps } from '../server/deps.server';
import { formFields, parseForm, submitSchema } from '../server/forms';
import { loadPostView } from '../server/views.server';
import { LoginNote, Shell } from '../components/shell';
import { StageTape, StatusTape, Stepper } from '../components/status';
import { ChannelPreviews } from '../components/previews';
import {
  Notice,
  PageHeader,
  Quote,
  Section,
  PendingButton,
} from '../components/ui';

const SUBMITTED_NOTE =
  'Ist beim Medienteam 🙌 Fragen, Änderungswünsche und die Links bekommst du per DM von @postomat.';

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { user, post, isAuthor } = await requirePostAccess(
    request,
    params['id'],
  );
  const isTeam = user.roles.includes('medienteam');
  // Members get a reduced view without internal Medienteam data.
  const view = await loadPostView(post.id, { forMember: !isTeam });
  const submitted = new URL(request.url).searchParams.has('abgeschickt');
  return {
    user: { username: user.username, roles: user.roles },
    view,
    isAuthor,
    isTeam,
    submitted,
  };
}

export async function action({ request, params }: ActionFunctionArgs) {
  const { user, post, isAuthor } = await requirePostAccess(
    request,
    params['id'],
  );
  const id = post.id;
  const deps = await getDeps();
  if (!isAuthor)
    return {
      error: 'Nur die Autorin oder der Autor kann den Beitrag abschicken.',
    };
  if (post.status !== 'sammeln') return { error: DM.alreadySubmitted };
  const parsed = parseForm(submitSchema, formFields(await request.formData()));
  if (!parsed.success) return { error: parsed.error };
  try {
    await submitPost(deps, id, user.username, parsed.data.note);
  } catch (e) {
    return { error: actionError(e) };
  }
  // Also reset the DM conversation and confirm there.
  await deps.db
    .update(conversations)
    .set({ state: null, postId: null })
    .where(eq(conversations.postId, id));
  await deps.queue.send('bot.dm', {
    matrixUserId: post.authorMatrixId,
    text: DM.submitted,
  });
  return redirect(`/b/${id}?abgeschickt=1`);
}

export default function Beitrag() {
  const { user, view, isAuthor, isTeam, submitted } =
    useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const nav = useNavigation();
  const p = view.post;
  return (
    <Shell user={user}>
      <PageHeader
        title={p.title}
        meta={p.factsLine}
        status={
          isTeam ? (
            <StatusTape status={p.status} version={p.version} />
          ) : p.status === 'sammeln' ? (
            // Once submitted, the stepper below shows the stage – no second chip.
            <StageTape stage={p.stage} />
          ) : undefined
        }
      >
        <LoginNote username={user.username} />
        {p.status !== 'sammeln' && <Stepper stage={p.stage} />}
      </PageHeader>
      {submitted && p.status !== 'sammeln' && (
        <Notice status="success">{SUBMITTED_NOTE}</Notice>
      )}
      {p.status === 'sammeln' && isAuthor ? (
        <Section
          id="abschicken"
          title="Ans Medienteam schicken"
          description="Das Medienteam prüft den Beitrag, passt bei Bedarf die Texte an und gibt ihn frei. Hat es Fragen oder Änderungswünsche, schreibt dir @postomat. Wenn er online ist, bekommst du die Links."
          className="border border-accent/40"
        >
          <Form method="post" className="grid gap-3">
            <label htmlFor="note" className="text-body">
              <b>Notiz fürs Medienteam</b>{' '}
              <span className="text-muted">
                (optional) – steht auf der Karte in #medienteam
              </span>
            </label>
            <TextArea
              id="note"
              name="note"
              rows={3}
              defaultValue={p.note ?? ''}
              className="w-full"
            />
            <div>
              <PendingButton
                type="submit"
                variant="primary"
                isPending={nav.state === 'submitting'}
              >
                Ans Medienteam schicken
              </PendingButton>
            </div>
            {result?.error && <Notice status="danger">{result.error}</Notice>}
          </Form>
        </Section>
      ) : (
        p.note && <Quote label="Notiz fürs Medienteam">{p.note}</Quote>
      )}
      <Section
        title="Vorschau"
        description={
          p.status === 'geplant' || p.status === 'online'
            ? 'So erscheint der Beitrag in den Kanälen.'
            : p.status === 'verworfen'
              ? 'So hätte der Beitrag ausgesehen – er wird nicht veröffentlicht (verworfen).'
              : 'So würde der Beitrag in den Kanälen aussehen (noch nicht veröffentlicht).'
        }
      >
        <ChannelPreviews view={view} />
      </Section>
    </Shell>
  );
}
