# Local development stack

Everything in `docker-compose.yml` runs **locally only**, with throwaway dev
credentials. Nothing here talks to a real Attraktor service.

## Start / stop

```sh
# core: Postgres, Synapse, Element Web, Keycloak, fake Meetup (+ matrix-seed)
docker compose up -d --wait

# core + channels: WordPress (+ MariaDB), MediaWiki, Nextcloud (+ wordpress-seed)
docker compose --profile channels up -d --wait

# smoke test from the host (cleans up after itself)
bash dev/verify.sh              # core
bash dev/verify.sh --channels   # core + channels

docker compose --profile channels stop        # stop, keep data
docker compose --profile channels down -v     # RESET: delete all containers + volumes
rm -f dev/.generated/nextcloud-app-password   # ...and the generated Nextcloud app password
```

`--wait` returns once every service is healthy **and** the seeds have finished
(the seed containers stay up idle and report healthy when done). A first start
takes about 1–2 minutes (Nextcloud install is the slowest part).

All seeds are idempotent: run them as often as you like.

| Re-run seed | Command                                                                                       |
| ----------- | --------------------------------------------------------------------------------------------- |
| Matrix      | `docker compose restart matrix-seed && docker compose logs -f matrix-seed`                    |
| WordPress   | `docker compose --profile channels restart wordpress-seed`                                    |
| MediaWiki   | `docker compose --profile channels restart mediawiki` (seed runs in its entrypoint)           |
| Nextcloud   | `docker compose --profile channels restart nextcloud` (hook `before-starting`)                |
| Keycloak    | realm is imported on container (re)creation: `docker compose up -d --force-recreate keycloak` |
| Postgres    | `postomat_test` is created by `dev/postgres/01-create-test-db.sql` on an empty volume only    |

## Services, URLs, credentials

| Service        | URL (host)             | Notes                                                         |
| -------------- | ---------------------- | ------------------------------------------------------------- |
| Postgres 17    | `localhost:55432`      | user `postomat` / `postomat`, DBs `postomat`, `postomat_test` |
| Synapse        | http://localhost:8008  | server_name `localhost`, SQLite                               |
| Element Web    | http://localhost:8080  | preconfigured for the local Synapse                           |
| Keycloak 26    | http://localhost:8180  | master console `admin` / `admin`                              |
| fake Meetup    | http://localhost:8084  | iCal feed + control API                                       |
| fake LLM       | http://localhost:8085  | OpenAI-compatible, deterministic (`AI_MODEL=fake-llm`)        |
| Ollama         | http://localhost:11434 | profile `ai`, pulls `OLLAMA_MODEL` on first start             |
| WordPress      | http://localhost:8081  | profile `channels`                                            |
| MediaWiki 1.43 | http://localhost:8082  | profile `channels`                                            |
| Nextcloud 31   | http://localhost:8083  | profile `channels`                                            |

Connection strings for the apps:

```
DATABASE_URL=postgres://postomat:postomat@localhost:55432/postomat
DATABASE_URL_TEST=postgres://postomat:postomat@localhost:55432/postomat_test
```

### Matrix (Synapse)

- Base URL `http://localhost:8008`, server name `localhost`.
- Users (created via the shared-secret admin API, secret `postomat-dev-registration-secret`):

  | User                  | Password           |                     |
  | --------------------- | ------------------ | ------------------- |
  | `@postomat:localhost` | `postomat-bot-dev` | the bot (not admin) |
  | `@lena:localhost`     | `postomat-dev`     |                     |
  | `@kai:localhost`      | `postomat-dev`     |                     |
  | `@mira:localhost`     | `postomat-dev`     |                     |
  | `@gast:localhost`     | `postomat-dev`     | in no room          |
  | `@admin:localhost`    | `postomat-dev`     | server admin        |

- Rooms (both end-to-end encrypted, `m.megolm.v1.aes-sha2`, private/invite-only):

  | Alias                   | Name                 | Joined                    | Created by |
  | ----------------------- | -------------------- | ------------------------- | ---------- |
  | `#mitglieder:localhost` | Attraktor Mitglieder | lena, kai, mira, postomat | lena       |
  | `#medienteam:localhost` | Medienteam           | kai, mira, postomat       | kai        |

  Room IDs change after a reset; resolve the alias or read them from
  `docker compose logs matrix-seed`.

- The seed logs every user in with the throwaway device `SEED` and logs out
  again. It never creates or touches the bot's real device `POSTOMATDEV`.
- E2EE is on by default for every new room
  (`encryption_enabled_by_default_for_room_type: all`). Rate limits are relaxed.
- Signing key and database live in the `synapse-data` volume (key generated on first start).

### Keycloak (OIDC)

- Issuer: `http://localhost:8180/realms/attraktor` (same for browser, host
  processes and containers, because `KC_HOSTNAME` is fixed).
- Client `postomat` (confidential), secret `postomat-dev-secret`; standard flow,
  PKCE (S256) accepted, direct access grants on (dev only); redirect and
  post-logout redirect `http://localhost:3000/*`, web origin `http://localhost:3000`.
- `groups` claim (group names, no path) in ID token, access token and userinfo.
  Users without groups (`gast`) get **no** `groups` claim at all, so treat a
  missing claim as `[]`.
- Realm users, password `postomat-dev` for all:

  | User  | Groups                     | `sub` (fixed)                          |
  | ----- | -------------------------- | -------------------------------------- |
  | lena  | mitglieder                 | `6b1c1a2e-0001-4c1a-9a00-00000000a001` |
  | kai   | mitglieder, medienteam     | `6b1c1a2e-0002-4c1a-9a00-00000000a002` |
  | mira  | mitglieder, medienteam     | `6b1c1a2e-0003-4c1a-9a00-00000000a003` |
  | gast  | –                          | `6b1c1a2e-0004-4c1a-9a00-00000000a004` |
  | admin | mitglieder, postomat-admin | `6b1c1a2e-0005-4c1a-9a00-00000000a005` |

  The realm `admin` user is separate from the master-console `admin`.

- The realm comes from `dev/keycloak/attraktor-realm.json`. Keycloak has no data
  volume: recreating the container re-imports the realm. User IDs are fixed in
  the JSON, so `sub` stays stable across resets.

Quick token check:

```sh
curl -s -X POST http://localhost:8180/realms/attraktor/protocol/openid-connect/token \
  -d grant_type=password -d client_id=postomat -d client_secret=postomat-dev-secret \
  -d username=kai -d password=postomat-dev -d scope=openid
```

### Fake Meetup iCal

Mimics `https://www.meetup.com/attraktor/events/ical/` (VCALENDAR with
Europe/Berlin VTIMEZONE, `UID:event_<id>@meetup.com`, `URL` pointing at
meetup.com, RFC 5545 escaping, 75-octet folding, CRLF). State lives in the
`fake-meetup-data` volume; the initial state is `dev/fake-meetup/events.json` (empty).

| Method | Path                      |                                     |
| ------ | ------------------------- | ----------------------------------- |
| GET    | `/attraktor/events/ical/` | the feed (`text/calendar`)          |
| GET    | `/_fake/events`           | list stored events (JSON)           |
| POST   | `/_fake/events`           | add or replace (same `id`) an event |
| DELETE | `/_fake/events`           | clear all events                    |
| GET    | `/healthz`                | health                              |

```sh
curl -X POST http://localhost:8084/_fake/events -H 'content-type: application/json' -d '{
  "id": "312070001", "title": "Lötkurs für Anfänger",
  "start": "2026-12-11T18:00", "end": "2026-12-11T21:00",
  "description": "Wir löten eine kleine Blinkschaltung."
}'
curl http://localhost:8084/attraktor/events/ical/
curl -X DELETE http://localhost:8084/_fake/events
```

`start`/`end` are local Europe/Berlin times. Optional field: `location`.

### AI endpoint: fake LLM and Ollama

Postomat needs an LLM for every chat message (no parser fallback). Locally both
options below use `AI_PROVIDER=openai-compatible`; hosted providers (`deepseek`,
`openai`, `anthropic`) are described in the main README.

- **`fake-llm`** (core, port 8085): deterministic stand-in, no download. Knows the
  walkthrough and the stack smoke test messages plus a few simple patterns; anything
  else comes back as `unclear`. Use it for `e2e:stack-smoke`:
  `AI_BASE_URL=http://localhost:8085/v1`, `AI_MODEL=fake-llm`.
- **`ollama`** (profile `ai`, port 11434): a real local model for trying the dialog in
  Element. `docker compose --profile ai up -d --wait` pulls `OLLAMA_MODEL`
  (default `qwen2.5:7b-instruct`, ~5 GB) once into the `ollama-data` volume.
  `AI_BASE_URL=http://localhost:11434/v1`, `AI_MODEL=qwen2.5:7b-instruct` (the
  `.env.example` default). A small local model is slower and less exact than a hosted
  one; `pnpm nx run ai:eval` measures it.
- **llama.cpp on a small CPU** (no container): for a CPU-only box such as an Intel N150.
  Build `llama-server` natively (`cmake -B build -DGGML_NATIVE=ON && cmake --build build
--target llama-server`); the generic nixpkgs/distro builds often lack AVX2 and are
  ~3× slower. Serve a GGUF with three slots, so interpret, texts and Meetup calls each keep
  their prompt cache:
  `llama-server -m Ministral-3-3B-Instruct-2512-Q4_K_M.gguf --alias ministral-3b -t 4 -np 3 -c 12288 --jinja --port 8091`.
  Then `AI_BASE_URL=http://localhost:8091/v1`, `AI_MODEL=ministral-3b`,
  `AI_PROMPT_STYLE=compact`, `AI_TIMEOUT_MS=120000` (the first call after a start reads the
  whole rules prompt; the startup probe does that). Set `AI_TEMPERATURE=0` too: llama.cpp
  samples at 0.8 by default, and a small model then sometimes copies values from the
  prompt examples or invents a title. For the channel texts `AI_TEXT_TEMPERATURE=0.3`
  keeps a little variety; at 0.7 a 3B model makes typos and invents details. The texts
  are what a small model does worst: Ministral 3B still slips into "Sie", broken German
  and invented facts now and then, Ministral 8B writes texts fit to publish. The code drops
  Markdown emphasis and fails (and retries) a text with a placeholder such as
  "[Datum]". Calls may take longer than 5 minutes: the AI client has no fetch timeout of its
  own, only `AI_TIMEOUT_MS`. `pnpm nx run e2e:chat-bench out.json` plays four member
  chats through the real bot with that model and records every reply, AI call and
  duration (Postgres from docker compose needed). The same chats run with the scripted AI in
  the e2e suite (`apps/e2e/tests/member-chats.spec.ts`).
- **llama.cpp on the integrated GPU** (Vulkan, e.g. the N150's Intel graphics): build with
  `-DGGML_VULKAN=ON` (needs the Vulkan headers and loader, `glslc` and the SPIR-V headers)
  and serve with `-ngl 99`. The GPU reads prompts 5–10× faster than the CPU; writing stays
  about as fast, since both share the memory. With Mesa 26.1 on the N150 two things gave
  garbage (empty or endless answers; perplexity = vocabulary size): the cooperative-matrix
  path and micro-batches of 512. Serve with `GGML_VK_DISABLE_COOPMAT=1` and `-ub 256`, and
  check a new driver or llama.cpp version with `llama-perplexity` against the CPU build.

### WordPress (profile `channels`)

- Site URL `http://localhost:8081`, permalinks `/%postname%/`, `WP_ENVIRONMENT_TYPE=local`.
- Admin `admin` / `admin-dev`.
- REST base `http://localhost:8081/wp-json/wp/v2`.
- User `postomat` (editor, login password `postomat-wp-dev`) with application
  password **`dev0 dev0 dev0 dev0 dev0 dev0`** (spaces optional). Auth: HTTP Basic
  `postomat:dev0 dev0 dev0 dev0 dev0 dev0`.
- Categories: `Termine` (slug `termine`), `Workshops` (slug `workshops`).
  Look up IDs via `GET /wp-json/wp/v2/categories?slug=termine`.
- MariaDB: db/user/password `wordpress`, root `root-dev` (not exposed on the host).

### MediaWiki (profile `channels`)

- `http://localhost:8082`, API `http://localhost:8082/api.php`, SQLite.
- Admin `Admin` / `postomat-dev-admin`.
- Bot user `Postomat` (group `bot`, login password `postomat-dev-user`) with a
  BotPassword: `lgname=Postomat@postomat`, `lgpassword=postomatdevbotpassword0123456789`,
  grants `basic, highvolume, editpage, createeditmovepage`.
- Custom namespace `Termin` (ID 3000) like production, so pages are
  `Termin:<Name>_<YYYY-MM-DD>`.
- `Template:Termin` is imported from `dev/mediawiki/Template_Termin.wikitext`
  on every start (parameters `date`, `enddate`, `title`, `url`, `visible`, `meetupid`).
- `LocalSettings.php` and the SQLite DB live in the `mediawiki-data` volume.

### Nextcloud (profile `channels`)

- `http://localhost:8083`, admin `admin` / `admin-dev`, SQLite.
- User `postomat` / `postomat-nextcloud-dev`, folder `/Postomat-Fotos`.
- WebDAV base `http://localhost:8083/remote.php/dav/files/postomat/Postomat-Fotos/`.
  HTTP Basic works with **either** the plain password `postomat-nextcloud-dev`
  **or** the generated app password in `dev/.generated/nextcloud-app-password`
  (random, created once on first start, gitignored).

## Differences from production

- Synapse: password login and shared-secret registration are dev-only; no
  federation; SQLite; relaxed rate limits.
- Keycloak: `start-dev` (HTTP, H2, no volume); direct access grants enabled on
  the `postomat` client for testing.
- MediaWiki: no Semantic MediaWiki, no Page Forms, no widgets, no OIDC login;
  `Template:Termin` is a simplified infobox; `Calendar.ics` does not exist.
- WordPress: application passwords over plain HTTP only work because of
  `WP_ENVIRONMENT_TYPE=local`.
- Nextcloud: SQLite, HTTP, no 2FA.
- Meetup: just a static feed; the `URL`s point at meetup.com but nothing ever fetches them.

## Troubleshooting

- **Docker/OrbStack keeps crashing** – check free disk space on the host
  (`df -h ~`); the images need several GB (Nextcloud alone ~1.3 GB).
- **MediaWiki "LocalSettings.php not found or not readable"** – the docroot is a
  sticky world-writable directory, and with `fs.protected_symlinks` the symlink
  to the volume must be owned by `www-data`. The entrypoint handles this.
- **MediaWiki bot login "bot password must be reset"** – happens if the
  `Postomat` user password is changed (it invalidates all bot passwords).
  Restarting the `mediawiki` container recreates the bot password.
- **Nextcloud answers slowly / 401 after failed logins** – brute-force
  protection throttles after wrong passwords; wait, or reset it for the client IP shown in the
  Nextcloud log: `docker compose exec -u www-data nextcloud php occ security:bruteforce:reset <ip>`.
- **`up --wait` fails with "container exited"** – one of the seeds failed; see
  `docker compose logs matrix-seed` / `wordpress-seed`.
- **Keycloak realm changes not picked up** – the realm is only imported on a new
  container: `docker compose up -d --force-recreate keycloak`.
- **Element shows "Can't connect to homeserver"** – Synapse is still starting;
  `docker compose ps` should show it `healthy`.
