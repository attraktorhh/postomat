/**
 * Chat benchmark for a real (local or hosted) model, not part of CI:
 *   pnpm nx run e2e:chat-bench out.json [scenario name prefix, e.g. Postomat]
 *
 * Plays the member chats (member-chats.ts) through the real bot logic
 * (Harness: Postgres + fakes) with the AI_* model from the environment, and
 * writes every bot reply, every AI call (input, output, duration) and the
 * time per message to a JSON file. Used to compare models by reading the
 * chats. The same chats run against the scripted AI in the e2e suite.
 */
import { writeFileSync } from 'node:fs';
import { loadEnv } from '@postomat/core';
import { createAiFromEnv, type AiService } from '@postomat/ai';
import { Harness } from './harness.ts';
import { playChat, SCENARIOS, type ChatResult } from './member-chats.ts';

interface AiCall {
  kind: string;
  ms: number;
  input: unknown;
  output?: unknown;
  error?: string;
}

/** Wraps the AiService and records every call with its duration. */
function recording(ai: AiService, calls: AiCall[]): AiService {
  const wrap =
    <A, R>(kind: string, fn: (a: A) => Promise<R>) =>
    async (a: A): Promise<R> => {
      const t = performance.now();
      try {
        const output = await fn(a);
        calls.push({ kind, ms: performance.now() - t, input: a, output });
        return output;
      } catch (e) {
        calls.push({
          kind,
          ms: performance.now() - t,
          input: a,
          error: e instanceof Error ? e.message : String(e),
        });
        throw e;
      }
    };
  return {
    interpret: wrap('interpret', (a) => ai.interpret(a)),
    interpretCandidateReply: wrap('candidate', (a) =>
      ai.interpretCandidateReply(a),
    ),
    writeTexts: wrap('texts', (a) => ai.writeTexts(a)),
    probe: () => ai.probe(),
    status: () => ai.status(),
  };
}

const out = process.argv[2] ?? 'chat-bench.json';
/** Optional: only the scenarios whose name starts with this ("Postomat"). */
const only = process.argv[3];
const env = loadEnv();
const real = createAiFromEnv(env, { warn: () => undefined });

const result = {
  model: env.AI_MODEL,
  structuredOutput: env.AI_STRUCTURED_OUTPUT,
  promptStyle: env.AI_PROMPT_STYLE,
  temperature: env.AI_TEMPERATURE ?? null,
  textTemperature: env.AI_TEXT_TEMPERATURE ?? null,
  startedAt: new Date().toISOString(),
  chats: [] as Array<
    ChatResult & { turns: Array<ChatResult['turns'][0] & { calls: AiCall[] }> }
  >,
};

for (const sc of SCENARIOS.filter((s) => !only || s.name.startsWith(only))) {
  const h = await new Harness().start();
  const calls: AiCall[] = [];
  // The bot reads deps.ai on every message (the harness shares the object).
  h.deps.ai = recording(real, calls);
  let seen = 0;
  console.log(`\n=== ${sc.name}`);
  const turns: (typeof result.chats)[0]['turns'] = [];
  const chat = await playChat(h, sc, (turn) => {
    turns.push({ ...turn, calls: calls.slice(seen) });
    seen = calls.length;
    console.log(`\n> ${turn.user}   (${(turn.ms / 1000).toFixed(1)} s)`);
    for (const b of turn.bot) console.log(b.replace(/^/gm, '  '));
  });
  result.chats.push({ ...chat, turns });
  writeFileSync(out, JSON.stringify(result, null, 2));
  await h.stop();
}
console.log(`\nwritten: ${out}`);
