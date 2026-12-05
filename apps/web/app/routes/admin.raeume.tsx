import {
  Form,
  useActionData,
  useLoaderData,
  useNavigation,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
} from 'react-router';
import { getRoomSettings, saveRoomSettings } from '@postomat/workflow';
import { requireUser } from '../server/auth.server';
import { getDeps } from '../server/deps.server';
import { formFields, parseForm, roomSettingsSchema } from '../server/forms';
import { botMatrixId, loadRoomDirectory } from '../server/views.server';
import { Shell } from '../components/shell';
import {
  ActionResultNotice,
  Notice,
  PageHeader,
  Section,
  PendingButton,
} from '../components/ui';

export async function loader({ request }: LoaderFunctionArgs) {
  const user = await requireUser(request, ['admin']);
  const deps = await getDeps();
  const dir = await loadRoomDirectory();
  const current = await getRoomSettings(deps);
  const botUser = await botMatrixId();
  // Map aliases from env seeding to room IDs where the directory knows them.
  const norm = (r: string) =>
    dir.rooms.find((x) => x.roomId === r || x.alias === r)?.roomId ?? r;
  return {
    user: { username: user.username, roles: user.roles },
    rooms: dir.rooms,
    updatedAt: dir.updatedAt,
    memberRooms: current.memberRooms.map(norm),
    medienteamRoom: current.medienteamRoom
      ? norm(current.medienteamRoom)
      : null,
    botUser,
  };
}

export async function action({ request }: ActionFunctionArgs) {
  const user = await requireUser(request, ['admin']);
  const deps = await getDeps();
  const form = await request.formData();
  const parsed = parseForm(roomSettingsSchema, {
    ...formFields(form),
    member: form.getAll('member'),
  });
  if (!parsed.success) return { error: parsed.error };
  await saveRoomSettings(
    deps,
    {
      memberRooms: parsed.data.member,
      medienteamRoom: parsed.data.medienteam,
    },
    user.username,
  );
  return {
    ok: 'Gespeichert. Der Bot übernimmt die Räume innerhalb von 5 Minuten.',
  };
}

export default function Raeume() {
  const data = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const saving = useNavigation().state === 'submitting';
  return (
    <Shell user={data.user}>
      <PageHeader
        title="Räume"
        meta={
          <>
            Wer in einem <b>Mitglieder-Raum</b> ist, darf Beiträge einreichen.
            Wer im <b>Medienteam-Raum</b> ist, darf freigeben; dort erscheinen
            auch die Karten.
          </>
        }
      />
      <details className="card card--secondary gap-2 text-body">
        <summary className="cursor-pointer font-semibold">
          So lädst du den Bot in einen Raum ein
        </summary>
        <ol className="list-decimal pl-5">
          <li>Raum in Element öffnen → Personen einladen.</li>
          <li>
            <code className="[overflow-wrap:anywhere]">{data.botUser}</code>{' '}
            einladen. Der Bot nimmt Einladungen von Mitgliedern automatisch an.
          </li>
          <li>Diese Seite neu laden und den Raum unten auswählen.</li>
        </ol>
      </details>
      <Section
        id="raeume"
        title="Räume des Bots"
        description={
          data.updatedAt
            ? `Raumliste vom Bot: ${new Date(data.updatedAt).toLocaleString(
                'de-DE',
                { timeZone: 'Europe/Berlin' },
              )}`
            : undefined
        }
      >
        {data.rooms.length === 0 ? (
          <Notice status="warning">
            Der Bot hat noch keine Räume gemeldet. Läuft er? Er aktualisiert die
            Liste beim Start und alle paar Minuten.
          </Notice>
        ) : (
          <Form method="post" className="grid gap-3">
            <ul className="grid gap-2">
              {data.rooms.map((r) => (
                <li
                  key={r.roomId}
                  className="grid gap-2 rounded-xl border border-border p-3 text-body sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center sm:gap-4"
                >
                  <span className="min-w-0">
                    <b className="[overflow-wrap:anywhere]">
                      {r.name ?? r.alias ?? r.roomId}
                    </b>
                    <span className="block text-meta text-muted [overflow-wrap:anywhere]">
                      {r.alias ?? r.roomId} · {r.memberCount} Mitglieder ·{' '}
                      {r.encrypted ? 'verschlüsselt' : 'unverschlüsselt'}
                    </span>
                  </span>
                  <label className="flex min-h-10 items-center gap-2">
                    <input
                      type="checkbox"
                      name="member"
                      value={r.roomId}
                      defaultChecked={data.memberRooms.includes(r.roomId)}
                      className="h-4 w-4 accent-accent"
                    />
                    Mitglieder
                  </label>
                  <label className="flex min-h-10 items-center gap-2">
                    <input
                      type="radio"
                      name="medienteam"
                      value={r.roomId}
                      defaultChecked={data.medienteamRoom === r.roomId}
                      className="h-4 w-4 accent-accent"
                    />
                    Medienteam
                  </label>
                </li>
              ))}
            </ul>
            <div>
              <PendingButton type="submit" variant="primary" isPending={saving}>
                Räume speichern
              </PendingButton>
            </div>
            <ActionResultNotice result={result} />
          </Form>
        )}
      </Section>
    </Shell>
  );
}
