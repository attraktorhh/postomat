import { Link, useLoaderData, type LoaderFunctionArgs } from 'react-router';
import { Card } from '@heroui/react';
import { requireUser } from '../server/auth.server';
import { botMatrixId, listMine } from '../server/views.server';
import { bannerSrc } from '../urls';
import { Shell } from '../components/shell';
import { StageTape, Stepper } from '../components/status';
import { PageHeader, Section } from '../components/ui';

export async function loader({ request }: LoaderFunctionArgs) {
  const user = await requireUser(request);
  return {
    user: { username: user.username, roles: user.roles },
    posts: await listMine(user.username),
    botLink: `https://matrix.to/#/${await botMatrixId()}`,
  };
}

function note(p: Awaited<ReturnType<typeof loader>>['posts'][number]): string {
  switch (p.status) {
    case 'sammeln':
      return 'Entwurf – schick ihn im Chat mit @postomat („abschicken“) oder auf der Beitragsseite ab.';
    case 'zur_freigabe':
      return 'Das Medienteam schaut es sich an.';
    case 'aenderung_gewuenscht':
      return 'Das Medienteam passt den Beitrag noch an – du musst nichts tun.';
    case 'geplant':
      return `Freigegeben${p.approvedBy ? ` von @${p.approvedBy}` : ''}. Einige Kanäle folgen noch.`;
    case 'online':
      return `Online: ${p.onlineChannels.join(', ') || '–'}${p.approvedBy ? ` · freigegeben von @${p.approvedBy}` : ''}`;
    case 'verworfen':
      return p.discardedBy && p.discardedBy !== p.author
        ? `Nicht veröffentlicht (verworfen von @${p.discardedBy}). Bei Fragen schreib @${p.discardedBy} in Matrix an.`
        : 'Nicht veröffentlicht (verworfen).';
    default:
      return '';
  }
}

export default function Meine() {
  const { user, posts, botLink } = useLoaderData<typeof loader>();
  return (
    <Shell user={user}>
      <PageHeader
        title="Meine Beiträge"
        meta={
          <>
            🔒 Angemeldet als <b>{user.username}</b> · Neuen Beitrag startest du
            im Chat mit{' '}
            <a
              className="pm-link"
              href={botLink}
              target="_blank"
              rel="noreferrer"
            >
              @postomat
            </a>
            .
          </>
        }
      />
      {posts.length === 0 && (
        <Section title="Noch keine Beiträge.">
          <p className="text-body">
            Schreib{' '}
            <a
              className="pm-link"
              href={botLink}
              target="_blank"
              rel="noreferrer"
            >
              @postomat
            </a>{' '}
            in Matrix, was du vorhast.
          </p>
        </Section>
      )}
      {posts.length > 0 && (
        <ul className="grid gap-3" aria-label="Beiträge">
          {posts.map((p) => (
            <li key={p.id}>
              <Card className="grid grid-cols-[64px_minmax(0,1fr)] gap-4 sm:grid-cols-[80px_minmax(0,1fr)]">
                {p.bannerId ? (
                  <img
                    src={bannerSrc(p.id, '4x5', p.bannerId)}
                    alt=""
                    className="aspect-[4/5] w-full rounded-lg object-cover"
                    loading="lazy"
                  />
                ) : (
                  <span
                    aria-hidden
                    className="aspect-[4/5] w-full rounded-lg bg-default"
                  />
                )}
                <div className="grid min-w-0 content-start gap-2">
                  <div className="grid min-w-0 gap-0.5">
                    <Link
                      to={`/b/${p.id}`}
                      className="text-heading [overflow-wrap:anywhere] hover:underline"
                    >
                      {p.title}
                    </Link>
                    <span className="text-meta text-muted">{p.sub}</span>
                  </div>
                  {p.status === 'sammeln' ? (
                    <StageTape stage={p.stage} size="sm" />
                  ) : (
                    <Stepper stage={p.stage} />
                  )}
                  <p className="text-meta text-muted">{note(p)}</p>
                  {p.links.length > 0 && (
                    <span className="flex flex-wrap gap-x-3 gap-y-1 text-meta">
                      {p.links.map((l) => (
                        <a
                          key={l.url}
                          href={l.url}
                          className="pm-link"
                          target="_blank"
                          rel="noreferrer"
                        >
                          {l.name} ↗
                        </a>
                      ))}
                    </span>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </Shell>
  );
}
