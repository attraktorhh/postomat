import {
  Link,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  isRouteErrorResponse,
  useRouteError,
  type MetaFunction,
} from 'react-router';
import { Brand, LogoutButton } from './components/shell';
import stylesHref from '../styles.css?url';

export const meta: MetaFunction = () => [{ title: 'Postomat' }];
export const links = () => [{ rel: 'stylesheet', href: stylesHref }];

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Meta />
        <Links />
      </head>
      <body className="min-h-screen">
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

/** Our own German error texts – not React Router's "Error: No route matches …". */
function ownMessage(data: unknown): boolean {
  return (
    typeof data === 'string' &&
    data !== '' &&
    data !== 'Nicht gefunden' &&
    !data.startsWith('Error:')
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  const forbidden = isRouteErrorResponse(error) && error.status === 403;
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  // e.g. a form POST the server refused (stale page, origin check)
  const badRequest = isRouteErrorResponse(error) && error.status === 400;
  // A 403 with a specific reason ("nur fürs Medienteam", "nicht dein
  // Beitrag") shows that reason; the plain one means "no Postomat group".
  const reason =
    forbidden && typeof error.data === 'string' && error.data !== 'Kein Zugang'
      ? error.data
      : null;
  const title = forbidden
    ? 'Kein Zugang'
    : notFound
      ? 'Nicht gefunden'
      : badRequest
        ? 'Formular konnte nicht gesendet werden'
        : 'Etwas ist schiefgelaufen';
  return (
    <div className="min-h-screen">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-page items-center px-4 py-3">
          <Brand />
        </div>
      </header>
      <main className="mx-auto grid max-w-page gap-6 px-4 py-10">
        <section
          className="card card--default gap-4"
          aria-labelledby="error-title"
        >
          <p className="pm-eyebrow">
            {isRouteErrorResponse(error) ? `Fehler ${error.status}` : 'Fehler'}
          </p>
          <h1 id="error-title" className="text-title">
            {title}
          </h1>
          <p className="text-body">
            {reason
              ? reason
              : forbidden
                ? 'Dein Attraktor-Login gehört zu keiner Postomat-Gruppe (mitglieder, medienteam, postomat-admin). Frag das Medienteam, wenn das nicht stimmt.'
                : notFound && !ownMessage(error.data)
                  ? 'Diese Seite gibt es nicht. Vielleicht ist der Link veraltet.'
                  : badRequest
                    ? 'Lade die Seite neu und versuch es noch einmal. Wenn es bleibt, sag dem Medienteam Bescheid.'
                    : isRouteErrorResponse(error) && ownMessage(error.data)
                      ? String(error.data)
                      : 'Lade die Seite neu – wenn es bleibt, sag dem Medienteam Bescheid.'}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            {/* Without any Postomat group "/" throws the same 403 again. */}
            {!(forbidden && !reason) && (
              <Link
                to="/"
                className="button button--primary inline-flex items-center"
              >
                Zur Startseite
              </Link>
            )}
            <LogoutButton />
          </div>
        </section>
      </main>
    </div>
  );
}
