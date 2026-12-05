import { Link, useLoaderData, type LoaderFunctionArgs } from 'react-router';
import { requireUser } from '../server/auth.server';
import { loadQueue } from '../server/views.server';
import { Shell } from '../components/shell';
import {
  POST_STATUS_COLOR,
  STATUS_TEXT,
  StatusTape,
} from '../components/status';
import { PageHeader } from '../components/ui';

export async function loader({ request }: LoaderFunctionArgs) {
  const user = await requireUser(request, ['medienteam']);
  return {
    user: { username: user.username, roles: user.roles },
    groups: await loadQueue(),
  };
}

export default function Redaktion() {
  const { user, groups } = useLoaderData<typeof loader>();
  const open = groups
    .filter(
      (g) => g.status === 'zur_freigabe' || g.status === 'aenderung_gewuenscht',
    )
    .reduce((n, g) => n + g.items.length, 0);
  return (
    <Shell user={user} wide>
      <PageHeader
        title="Redaktion"
        meta={
          open === 1
            ? '1 Beitrag wartet auf das Medienteam.'
            : `${open} Beiträge warten auf das Medienteam.`
        }
      />
      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-4">
        {groups.map((g) => (
          <section
            key={g.label}
            aria-labelledby={`queue-${g.status}`}
            className="grid content-start gap-3"
          >
            <h2
              id={`queue-${g.status}`}
              className="flex items-baseline justify-between gap-2 border-b border-border pb-1 text-heading"
            >
              <span>
                {g.label}
                {g.status === 'online' ? (
                  <span className="text-meta font-normal text-muted">
                    {' '}
                    (letzte 30 Tage)
                  </span>
                ) : null}
              </span>
              <span
                className={`text-meta font-semibold ${STATUS_TEXT[POST_STATUS_COLOR[g.status]]}`}
                aria-label={`${g.items.length} Beiträge`}
              >
                {g.items.length}
              </span>
            </h2>
            {g.items.length === 0 && (
              <p className="text-meta text-muted">Nichts zu tun.</p>
            )}
            <ul className="grid gap-2">
              {g.items.map((i) => (
                <li key={i.id}>
                  <Link
                    to={`/redaktion/${i.id}`}
                    className="card card--default grid gap-1 p-3 transition-colors hover:bg-surface-secondary"
                  >
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">
                        {i.title}
                      </span>
                      <StatusTape
                        status={g.status}
                        version={i.version}
                        size="sm"
                      />
                    </span>
                    <span className="text-meta text-muted">
                      {i.meta}
                      {i.version > 1 && g.status !== 'zur_freigabe'
                        ? ` · v${i.version}`
                        : ''}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Shell>
  );
}
