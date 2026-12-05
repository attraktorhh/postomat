import { Button } from '@heroui/react';
import { NavLink } from 'react-router';
import type { Role } from '../server/roles';

export interface ShellUser {
  username: string;
  roles: Role[];
}

/** Product name with a small Attraktor-mint mark. */
export function Brand() {
  return (
    <a
      href="/"
      className="flex items-center gap-2 text-heading font-bold text-foreground"
    >
      <span
        aria-hidden
        className="inline-block h-3 w-3 rounded-full bg-brand-mint ring-2 ring-accent/60"
      />
      Postomat
    </a>
  );
}

/**
 * Page frame: top bar (brand, role-based navigation, user + Abmelden) and a
 * centred main column. `wide` is for the Redaktion pages. Works down to 360px:
 * the navigation wraps into its own row below the brand.
 */
export function Shell({
  user,
  children,
  wide = false,
}: {
  user: ShellUser;
  children: React.ReactNode;
  wide?: boolean;
}) {
  const nav = [
    { to: '/meine', label: 'Meine Beiträge', show: true },
    {
      to: '/redaktion',
      label: 'Redaktion',
      show: user.roles.includes('medienteam'),
    },
    { to: '/admin/raeume', label: 'Räume', show: user.roles.includes('admin') },
  ].filter((n) => n.show);
  const width = wide ? 'max-w-page-wide' : 'max-w-page';
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-border bg-surface">
        <div
          className={`mx-auto grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-2 md:flex ${width}`}
        >
          <Brand />
          <nav
            aria-label="Hauptnavigation"
            className="order-last col-span-2 -mx-1 flex gap-1 overflow-x-auto md:order-none md:mx-0"
          >
            {nav.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                className={({ isActive }) =>
                  `inline-flex min-h-10 items-center rounded-full px-3 text-meta font-medium whitespace-nowrap md:min-h-9 ${
                    isActive
                      ? 'bg-accent/10 text-accent-text'
                      : 'text-muted hover:bg-default hover:text-foreground'
                  }`
                }
              >
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="flex items-center justify-end gap-2 md:ml-auto">
            <span className="max-w-32 truncate text-meta text-muted">
              @{user.username}
            </span>
            <LogoutButton />
          </div>
        </div>
      </header>
      <main className={`mx-auto grid gap-6 px-4 py-6 ${width}`}>
        {children}
      </main>
    </div>
  );
}

/** "Abmelden" as a POST form (other sites cannot log users out). */
export function LogoutButton() {
  return (
    <form method="post" action="/auth/logout" className="inline">
      {/* Ends the Keycloak session too (end-session redirect). */}
      <Button
        type="submit"
        size="sm"
        variant="ghost"
        aria-label="Abmelden (Postomat und Attraktor-Login)"
      >
        <span title="Meldet dich bei Postomat und beim Attraktor-Login ab">
          Abmelden
        </span>
      </Button>
    </form>
  );
}

export function LoginNote({ username }: { username: string }) {
  return (
    <p className="text-meta text-muted">
      🔒 Angemeldet über Attraktor-Login (Keycloak) als <b>{username}</b>
    </p>
  );
}
