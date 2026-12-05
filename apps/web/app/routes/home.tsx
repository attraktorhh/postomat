import { redirect, type LoaderFunctionArgs } from 'react-router';
import { Button } from '@heroui/react';
import { getUser } from '../server/auth.server';
import { Brand } from '../components/shell';

export async function loader({ request }: LoaderFunctionArgs) {
  const user = await getUser(request);
  if (!user) return null;
  if (!user.roles.length) throw new Response('Kein Zugang', { status: 403 });
  return redirect(user.roles.includes('medienteam') ? '/redaktion' : '/meine');
}

export default function Home() {
  return (
    <main className="mx-auto grid min-h-screen max-w-md content-center gap-6 px-4 py-10">
      <Brand />
      <section
        className="card card--default gap-4"
        aria-labelledby="home-title"
      >
        <h1 id="home-title" className="text-title">
          Beiträge für den Attraktor
        </h1>
        <p className="text-body">
          Erzähl dem Bot <b>@postomat</b> in Matrix, was du vorhast. Hier siehst
          du deine Beiträge und das Medienteam bearbeitet sie.
        </p>
        <form action="/auth/login" method="get">
          <Button type="submit" variant="primary" fullWidth>
            Mit Attraktor-Login anmelden
          </Button>
        </form>
      </section>
    </main>
  );
}
