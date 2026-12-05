import { describe, expect, it } from 'vitest';
import { APICallError } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import {
  emptyAiFacts,
  INTENTS,
  loadEnv,
  type InterpretContext,
} from '@postomat/core';
import {
  AiError,
  allowedIntents,
  createAiFromEnv,
  createAiService,
  requireAiConfig,
  waitForAi,
  type AiService,
} from '../src/index.ts';

const result = (obj: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(obj) }],
  finishReason: { unified: 'stop' as const, raw: 'stop' },
  usage: {
    inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 10, text: 10, reasoning: 0 },
  },
  warnings: [],
});

const NOW = new Date('2026-11-23T13:02:00Z'); // Monday, 14:02 in Berlin
const quiet = { warn: () => undefined };

const interpretation = (over: Record<string, unknown> = {}) => ({
  intent: 'provide_info',
  type: 'event',
  facts: {
    ...emptyAiFacts(),
    title: 'Lötkurs für Anfänger',
    date: '2026-11-27',
  },
  consent: null,
  instruction: null,
  text: null,
  ...over,
});

const context: InterpretContext = {
  expecting: 'startTime',
  question: 'Um wie viel Uhr geht’s los?',
  type: 'event',
  facts: { title: 'Lötkurs für Anfänger', date: '2026-11-27' },
  hasPhoto: false,
  openRueckfrage: null,
  pendingConfirmation: null,
};

function service(
  doGenerate: MockLanguageModelV4['doGenerate'],
  timeoutMs = 1000,
) {
  const model = new MockLanguageModelV4({ doGenerate });
  return { model, ai: createAiService(model, { timeoutMs, logger: quiet }) };
}

async function failure(p: Promise<unknown>): Promise<AiError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(AiError);
    return e as AiError;
  }
  throw new Error('expected an AiError');
}

describe('AiService.interpret', () => {
  it('returns the structured result and sends now, timezone and context but no IDs or names', async () => {
    const { model, ai } = service(
      async () => result(interpretation()) as never,
    );
    const r = await ai.interpret({
      text: 'Ich will nächsten Freitag einen Lötkurs für Anfänger machen',
      context,
      now: NOW,
    });
    expect(r.intent).toBe('provide_info');
    expect(r.facts.date).toBe('2026-11-27');
    const sent = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(sent).toContain('Montag, 2026-11-23, 14:02 Uhr');
    expect(sent).toContain('Europe/Berlin');
    expect(sent).toContain('startTime'); // expected answer
    expect(sent).toContain('Lötkurs für Anfänger'); // known facts
    expect(sent).not.toMatch(/@\w+:/);
    expect(sent).not.toMatch(/lena|kai|mira/i);
  });

  it('retries once on a schema mismatch, then fails with a typed error', async () => {
    const { model, ai } = service(
      async () => result({ nonsense: true }) as never,
    );
    const e = await failure(ai.interpret({ text: 'x', context, now: NOW }));
    expect(e.kind).toBe('schema');
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(ai.status().lastError).toBe('interpret: schema');
  });

  it('accepts a valid result on the schema retry', async () => {
    let n = 0;
    const { ai } = service(
      async () =>
        (n++ === 0
          ? result({ intent: 'nope' })
          : result(interpretation())) as never,
    );
    expect((await ai.interpret({ text: 'x', context, now: NOW })).intent).toBe(
      'provide_info',
    );
  });

  it('fails with kind timeout when the model does not answer in time', async () => {
    const { ai } = service(
      (opts) =>
        new Promise((_, reject) =>
          opts.abortSignal?.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          }),
        ),
      50,
    );
    expect(
      (await failure(ai.interpret({ text: 'x', context, now: NOW }))).kind,
    ).toBe('timeout');
  });

  it('fails with kind http on an endpoint error', async () => {
    const { ai } = service(async () => {
      throw new APICallError({
        message: 'down',
        url: 'http://llm.test',
        requestBodyValues: {},
        statusCode: 503,
        isRetryable: false,
      });
    });
    const e = await failure(ai.interpret({ text: 'x', context, now: NOW }));
    expect(e.kind).toBe('http');
    expect(e.message).toContain('503');
  });
});

describe('AiService.interpretCandidateReply', () => {
  const candidates = [
    { title: 'Lötkurs', date: '2026-12-11', time: '18:00' },
    { title: 'Löten für Kids', date: '2026-12-11', time: '18:30' },
  ];
  it.each([
    [2, { choice: 2 }],
    ['none', { choice: 'none' }],
    ['unrelated', { choice: 'unrelated' }],
    [5, { choice: 'unrelated' }],
  ] as const)('maps %j', async (choice, expected) => {
    const { model, ai } = service(async () => result({ choice }) as never);
    expect(
      await ai.interpretCandidateReply({ text: 'das zweite', candidates }),
    ).toEqual(expected);
    expect(JSON.stringify(model.doGenerateCalls[0].prompt)).toContain(
      'Löten für Kids',
    );
  });
  it('throws on failure', async () => {
    const { ai } = service(async () => result({}) as never);
    expect(
      (await failure(ai.interpretCandidateReply({ text: '2', candidates })))
        .kind,
    ).toBe('schema');
  });
});

describe('AiService.writeTexts', () => {
  const texts = {
    hookDe: 'Lust auf Löten? 🔥',
    bodyDe: 'Du lernst löten.',
    titleEn: 'Soldering',
    bodyEn: 'You learn soldering.',
    shortEn: 'Soldering at Attraktor.',
    costsEn: '€5 for material',
  };
  it('returns the texts', async () => {
    const { ai } = service(async () => result(texts) as never);
    expect(
      await ai.writeTexts({
        type: 'event',
        facts: { title: 'Lötkurs', costs: '5 € Material' },
      }),
    ).toEqual(texts);
  });
  it('drops a cost text when the post has no costs', async () => {
    const { ai } = service(async () => result(texts) as never);
    const t = await ai.writeTexts({ type: 'projekt', facts: { title: 'Uhr' } });
    expect(t.costsEn).toBeUndefined();
  });
  it('plain text: drops Markdown emphasis, keeps a gender star', async () => {
    const { ai } = service(
      async () =>
        result({
          ...texts,
          bodyDe: 'Der **Postomat** hilft *allen* Teilnehmer*innen.',
          bodyEn: '__Postomat__ helps *everyone*.',
        }) as never,
    );
    const t = await ai.writeTexts({ type: 'projekt', facts: {} });
    expect(t.bodyDe).toBe('Der Postomat hilft allen Teilnehmer*innen.');
    expect(t.bodyEn).toBe('Postomat helps everyone.');
  });
  it('a placeholder fails the try; the second try counts', async () => {
    let n = 0;
    const { model, ai } = service(
      async () =>
        result(
          n++ === 0
            ? { ...texts, shortEn: 'Live since [insert date].' }
            : texts,
        ) as never,
    );
    const t = await ai.writeTexts({ type: 'projekt', facts: {} });
    expect(t.shortEn).toBe(texts.shortEn);
    expect(model.doGenerateCalls).toHaveLength(2);
  });
  it.each(['{date}', 'TBD', 'um XX Uhr'])(
    'never returns a placeholder (%s)',
    async (p) => {
      const { ai } = service(
        async () =>
          result({ ...texts, bodyDe: `Am ${p} geht’s los.` }) as never,
      );
      expect(
        (await failure(ai.writeTexts({ type: 'event', facts: {} }))).kind,
      ).toBe('schema');
    },
  );
  it('never returns empty texts', async () => {
    const { ai } = service(
      async () => result({ ...texts, bodyDe: ' ' }) as never,
    );
    expect(
      (await failure(ai.writeTexts({ type: 'event', facts: {} }))).kind,
    ).toBe('schema');
  });
  it('re-tries once and then fails on a runaway text', async () => {
    const { model, ai } = service(
      async () => result({ ...texts, bodyDe: 'x'.repeat(2001) }) as never,
    );
    expect(
      (await failure(ai.writeTexts({ type: 'event', facts: {} }))).kind,
    ).toBe('schema');
    expect(model.doGenerateCalls).toHaveLength(2);
  });
});

describe('configuration and startup', () => {
  it('requires AI_BASE_URL and AI_MODEL', () => {
    expect(() => requireAiConfig(loadEnv({}))).toThrow(
      'AI configuration missing: AI_BASE_URL, AI_MODEL',
    );
    // Hosted providers have a default base URL but need a key.
    expect(() =>
      requireAiConfig(loadEnv({ AI_PROVIDER: 'deepseek', AI_MODEL: 'm' })),
    ).toThrow('AI configuration missing: AI_API_KEY');
    expect(
      requireAiConfig(
        loadEnv({ AI_PROVIDER: 'anthropic', AI_MODEL: 'm', AI_API_KEY: 'k' }),
      ).provider,
    ).toBe('anthropic');
    expect(() =>
      createAiFromEnv(loadEnv({ AI_BASE_URL: 'http://localhost:11434/v1' })),
    ).toThrow('AI configuration missing: AI_MODEL');
    expect(
      createAiFromEnv(
        loadEnv({ AI_BASE_URL: 'http://localhost:11434/v1', AI_MODEL: 'm' }),
      ),
    ).toBeTruthy();
  });

  it('has no switch to disable AI', () => {
    expect(() => loadEnv({ AI_PROVIDER: 'none' })).toThrow();
  });

  it('waits for the endpoint and succeeds once the probe answers', async () => {
    let n = 0;
    const { ai } = service(async () => {
      if (n++ < 2) throw new Error('connect ECONNREFUSED');
      return result(interpretation({ intent: 'smalltalk_or_thanks' })) as never;
    });
    await waitForAi(ai, { timeoutMs: 2000, intervalMs: 10 });
    expect(n).toBe(3);
  });

  it('fails at once on errors waiting cannot fix (HTTP 4xx)', async () => {
    let n = 0;
    const ai: AiService = {
      ...service(async () => result({}) as never).ai,
      probe: async () => {
        n++;
        throw new AiError('http', 'AI endpoint returned 400', { status: 400 });
      },
    };
    const e = await failure(waitForAi(ai, { timeoutMs: 5000, intervalMs: 10 }));
    expect(n).toBe(1);
    expect(e.message).toBe(
      'AI startup probe failed after 1 attempt(s): AI endpoint returned 400',
    );
  });

  it('gives up after the startup timeout', async () => {
    const ai: AiService = {
      ...service(async () => result({}) as never).ai,
      probe: async () => {
        throw new AiError('http', 'connect ECONNREFUSED');
      },
    };
    const e = await failure(waitForAi(ai, { timeoutMs: 50, intervalMs: 20 }));
    expect(e.message).toContain('AI startup probe failed');
  });
});

describe('provider packages and structured-output modes', () => {
  /** A fake HTTP endpoint that records what the provider package sends. */
  function endpoint(content: unknown) {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetch = (async (url: string | URL, init?: RequestInit) => {
      requests.push({
        url: String(url),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      return new Response(
        JSON.stringify({
          id: 'x',
          object: 'chat.completion',
          created: 0,
          model: 'm',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: JSON.stringify(content) },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    }) as typeof globalThis.fetch;
    return { fetch, requests };
  }
  const ask = (env: Record<string, string>, content: unknown) => {
    const e = endpoint(content);
    const ai = createAiFromEnv(loadEnv(env), quiet, { fetch: e.fetch });
    return { ai, requests: e.requests };
  };
  const systemText = (body: Record<string, unknown>) =>
    (body['messages'] as Array<{ role: string; content: unknown }>)
      .filter((m) => m.role === 'system')
      .map((m) => String(m.content))
      .join('\n');

  it('openai-compatible: strict JSON schema by default', async () => {
    const { ai, requests } = ask(
      { AI_BASE_URL: 'http://llm.test/v1', AI_MODEL: 'm' },
      interpretation(),
    );
    const r = await ai.interpret({ text: 'x', context, now: NOW });
    expect(r.intent).toBe('provide_info');
    expect(requests[0].url).toBe('http://llm.test/v1/chat/completions');
    expect((requests[0].body['response_format'] as { type: string }).type).toBe(
      'json_schema',
    );
  });

  it('openai-compatible with AI_STRUCTURED_OUTPUT=json: JSON mode, schema in the prompt', async () => {
    const { ai, requests } = ask(
      {
        AI_BASE_URL: 'http://llm.test/v1',
        AI_MODEL: 'm',
        AI_STRUCTURED_OUTPUT: 'json',
      },
      interpretation(),
    );
    await ai.interpret({ text: 'x', context, now: NOW });
    const body = requests[0].body;
    expect(body['response_format']).toEqual({ type: 'json_object' });
    expect(systemText(body)).toContain('"intent"');
    expect(systemText(body)).toContain('alle_einverstanden');
  });

  it('deepseek: the DeepSeek package, JSON mode with the schema in the prompt', async () => {
    const { ai, requests } = ask(
      { AI_PROVIDER: 'deepseek', AI_MODEL: 'deepseek-flash', AI_API_KEY: 'k' },
      interpretation(),
    );
    const r = await ai.interpret({ text: 'x', context, now: NOW });
    expect(r.facts.title).toBe('Lötkurs für Anfänger');
    expect(requests[0].url).toBe('https://api.deepseek.com/chat/completions');
    expect(requests[0].body['response_format']).toEqual({
      type: 'json_object',
    });
    expect(systemText(requests[0].body)).toContain('"intent"');
  });

  it('AI_PROMPT_STYLE=compact: static system prompt, optional fields, short context', async () => {
    const env = {
      AI_BASE_URL: 'http://llm.test/v1',
      AI_MODEL: 'm',
      AI_PROMPT_STYLE: 'compact',
    };
    // The model only writes what the message says.
    const { ai, requests } = ask(env, {
      intent: 'provide_info',
      startTime: '18:00',
    });
    const r = await ai.interpret({ text: '18 Uhr', context, now: NOW });
    expect(r).toEqual({
      intent: 'provide_info',
      type: null,
      consent: null,
      facts: { ...emptyAiFacts(), startTime: '18:00' },
      instruction: null,
      text: null,
    });
    const body = requests[0].body;
    const schema = (
      body['response_format'] as { json_schema: { schema: unknown } }
    ).json_schema.schema;
    // One shape per intent that fits the open question (startTime).
    const shapes = (
      schema as unknown as {
        oneOf: Array<{
          properties: { intent: { const: string } };
          required: string[];
        }>;
      }
    ).oneOf;
    const intents = shapes.map((v) => v.properties.intent.const);
    expect(intents).toContain('skip_optional');
    expect(intents).not.toContain('answer_consent');
    expect(intents).not.toContain('confirm_submit');
    const shape = (i: string) =>
      shapes.find((v) => v.properties.intent.const === i)!;
    expect(shape('provide_info').required).toEqual(['intent']);
    expect(shape('note_for_team').required).toEqual(['intent', 'text']);
    // Cacheable: the system prompt is the same all day, the time of day and
    // the context are in the user message.
    const later = ask(env, { intent: 'unclear' });
    await later.ai.interpret({
      text: 'x',
      context: { ...context, expecting: 'date' },
      now: new Date('2026-11-23T20:59:00Z'),
    });
    expect(systemText(later.requests[0].body)).toBe(systemText(body));
    expect(systemText(body)).toContain('Mo 2026-11-23 (heute)');
    expect(systemText(body)).not.toContain('14:02');
    const user = JSON.stringify(body['messages']);
    expect(user).not.toContain('14:02');
    expect(user).toContain('Erwartet: startTime');
    expect(user).toContain('Bekannt: date: 2026-11-27 (Freitag)');
    expect(user).not.toMatch(/@\w+:|lena/i);

    const texts = ask(env, {
      hookDe: 'Löten lernen? 🔥',
      bodyDe: 'Komm vorbei.',
      titleEn: 'Soldering',
      bodyEn: 'Come by.',
      shortEn: 'Soldering on Friday.',
    });
    const t = await texts.ai.writeTexts({
      type: 'event',
      facts: { title: 'Lötkurs' },
    });
    expect(t.costsEn).toBeUndefined();
    expect(t.hookDe).toBe('Löten lernen? 🔥');
  });

  it('passes AI_REASONING to the provider', async () => {
    const { ai, requests } = ask(
      {
        AI_PROVIDER: 'deepseek',
        AI_MODEL: 'deepseek-flash',
        AI_API_KEY: 'k',
        AI_REASONING: 'none',
      },
      interpretation(),
    );
    await ai.interpret({ text: 'x', context, now: NOW });
    expect(JSON.stringify(requests[0].body)).toContain('disabled');
  });

  it('AI_TEMPERATURE for reading, AI_TEXT_TEMPERATURE for the texts; unset sends none', async () => {
    const env = { AI_BASE_URL: 'http://llm.test/v1', AI_MODEL: 'm' };
    const read = ask({ ...env, AI_TEMPERATURE: '0' }, interpretation());
    await read.ai.interpret({ text: 'x', context, now: NOW });
    expect(read.requests[0].body['temperature']).toBe(0);

    const write = ask(
      {
        ...env,
        AI_PROMPT_STYLE: 'compact',
        AI_TEMPERATURE: '0',
        AI_TEXT_TEMPERATURE: '0.7',
      },
      {
        hookDe: 'Löten? 🔥',
        bodyDe: 'Komm vorbei.',
        titleEn: 'Soldering',
        bodyEn: 'Come by.',
        shortEn: 'Soldering.',
      },
    );
    await write.ai.writeTexts({ type: 'event', facts: { title: 'Lötkurs' } });
    expect(write.requests[0].body['temperature']).toBe(0.7);

    const unset = ask({ ...env, AI_TEMPERATURE: ' ' }, interpretation());
    await unset.ai.interpret({ text: 'x', context, now: NOW });
    expect(unset.requests[0].body).not.toHaveProperty('temperature');
  });

  describe('AI_PROMPT_STYLE=compact', () => {
    const env = {
      AI_BASE_URL: 'http://llm.test/v1',
      AI_MODEL: 'm',
      AI_PROMPT_STYLE: 'compact',
    };
    const intentsOf = (body: Record<string, unknown>) =>
      (
        (body['response_format'] as { json_schema: { schema: unknown } })
          .json_schema.schema as {
          oneOf: Array<{ properties: { intent: { const: string } } }>;
        }
      ).oneOf.map((v) => v.properties.intent.const);

    it('drops placeholder values ("?", "-") the model writes for unknown facts', async () => {
      const { ai } = ask(env, {
        intent: 'provide_info',
        title: '?',
        costs: '-',
        places: 8,
      });
      const r = await ai.interpret({ text: 'x', context, now: NOW });
      expect(r.facts.title).toBeNull();
      expect(r.facts.costs).toBeNull();
      expect(r.facts.places).toBe(8);
    });

    it('the calendar starts on this week’s Monday and spans five weeks', async () => {
      const { ai, requests } = ask(env, { intent: 'unclear' });
      // Sunday 2026-11-29: the week began on Monday 2026-11-23.
      await ai.interpret({
        text: 'x',
        context,
        now: new Date('2026-11-29T10:00:00Z'),
      });
      const system = systemText(requests[0].body);
      expect(system).toContain('Heute ist Sonntag, 2026-11-29.');
      expect(system).toMatch(/Kalender:\nMo 2026-11-23, /);
      expect(system).toContain('So 2026-11-29 (heute)');
      expect(system).toContain('So 2026-12-27');
      expect(system).not.toContain('2026-12-28');
    });

    it('Meetup candidates: a closed list of the real numbers', async () => {
      const candidates = [
        { title: 'Lötkurs', date: '2026-12-11', time: '18:00' },
        { title: 'Repair Café', date: '2026-12-05', time: '14:00' },
      ];
      const two = ask(env, { choice: '2' });
      expect(
        await two.ai.interpretCandidateReply({
          text: 'das zweite',
          candidates,
        }),
      ).toEqual({ choice: 2 });
      const schema = (
        two.requests[0].body['response_format'] as {
          json_schema: {
            schema: { properties: { choice: { enum: string[] } } };
          };
        }
      ).json_schema.schema;
      expect([...schema.properties.choice.enum].sort()).toEqual([
        '1',
        '2',
        'none',
        'unrelated',
      ]);
      expect(JSON.stringify(two.requests[0].body['messages'])).toContain(
        '2: Repair Café, 2026-12-05, 14:00',
      );

      const none = ask(env, { choice: 'none' });
      expect(
        await none.ai.interpretCandidateReply({ text: 'keins', candidates }),
      ).toEqual({ choice: 'none' });
    });

    it('texts: dates and times written out, a cost text only with costs', async () => {
      const out = {
        hookDe: 'Löten? 🔥',
        bodyDe: 'Komm vorbei.',
        titleEn: 'Soldering',
        bodyEn: 'Come by.',
        shortEn: 'Soldering on Friday.',
      };
      const schemaOf = (body: Record<string, unknown>) =>
        (
          body['response_format'] as {
            json_schema: { schema: { properties: Record<string, unknown> } };
          }
        ).json_schema.schema.properties;
      const event = ask(env, { ...out, costsEn: '€5 for material' });
      const t = await event.ai.writeTexts({
        type: 'event',
        facts: {
          title: 'Lötkurs',
          date: '2026-12-11',
          startTime: '18:00',
          endTime: '21:00',
          costs: '5 € Material',
        },
      });
      expect(t.costsEn).toBe('€5 for material');
      const user = JSON.stringify(event.requests[0].body['messages']);
      expect(user).toContain('Datum: Freitag, 11.12.2026 (Friday, 11 Dec)');
      expect(user).toContain('Uhrzeit: 18 – 21 Uhr (6–9 pm)');
      expect(user).toContain('Kosten: 5 € Material');
      expect(schemaOf(event.requests[0].body)).toHaveProperty('costsEn');

      const project = ask(env, out);
      await project.ai.writeTexts({
        type: 'projekt',
        facts: { title: 'Nixie-Uhr', trickiest: 'Die 170 V' },
      });
      expect(JSON.stringify(project.requests[0].body['messages'])).toContain(
        'Das Kniffligste: Die 170 V',
      );
      expect(schemaOf(project.requests[0].body)).not.toHaveProperty('costsEn');
    });

    it('the startup probe uses the compact prompt with every intent', async () => {
      const { ai, requests } = ask(env, { intent: 'smalltalk_or_thanks' });
      await ai.probe();
      expect(systemText(requests[0].body)).toContain('Heute ist');
      expect(intentsOf(requests[0].body)).toEqual([...INTENTS]);
      expect(JSON.stringify(requests[0].body['messages'])).toContain(
        'Nachricht: Hallo',
      );
    });
  });
});

describe('allowedIntents (compact questionnaire)', () => {
  const ctx = (over: Partial<InterpretContext>): InterpretContext => ({
    ...context,
    ...over,
  });

  it('only the consent answer fits the consent question, not a post type', () => {
    const a = allowedIntents(ctx({ expecting: 'consent' }));
    expect(a).toContain('answer_consent');
    expect(a).not.toContain('choose_type');
    expect(a).not.toContain('confirm_submit');
    // Commands and corrections fit any question.
    expect(a).toEqual(expect.arrayContaining(['provide_info', 'cmd_cancel']));
  });

  it('a new conversation may choose the type; a fact question may be skipped', () => {
    expect(allowedIntents(ctx({ expecting: null }))).toContain('choose_type');
    const title = allowedIntents(ctx({ expecting: 'title' }));
    expect(title).toContain('skip_optional');
    expect(title).not.toContain('answer_consent');
  });

  it('after "nein" to the summary only the wish fits, never a submit', () => {
    const a = allowedIntents(ctx({ expecting: 'text_change' }));
    expect(a).toContain('request_text_change');
    expect(a).toContain('cmd_cancel');
    for (const i of ['confirm_submit', 'confirm_yes', 'confirm_no'] as const)
      expect(a).not.toContain(i);
  });

  it('the review allows submit, yes/no and a text wish', () => {
    expect(allowedIntents(ctx({ expecting: 'submit' }))).toEqual(
      expect.arrayContaining([
        'confirm_submit',
        'confirm_yes',
        'confirm_no',
        'request_text_change',
      ]),
    );
  });

  it('an open Rückfrage adds its answer', () => {
    expect(allowedIntents(ctx({ expecting: 'title' }))).not.toContain(
      'answer_rueckfrage',
    );
    expect(
      allowedIntents(ctx({ expecting: 'title', openRueckfrage: 'Ab wann?' })),
    ).toContain('answer_rueckfrage');
  });

  it('keeps the canonical intent order', () => {
    const a = allowedIntents(ctx({ expecting: 'photo' }));
    expect(a).toEqual(INTENTS.filter((i) => a.includes(i)));
  });
});

describe('temperature settings', () => {
  it('accepts 0–2, treats empty as unset, rejects anything else', () => {
    expect(loadEnv({ AI_TEMPERATURE: '0' }).AI_TEMPERATURE).toBe(0);
    expect(loadEnv({ AI_TEXT_TEMPERATURE: '0.7' }).AI_TEXT_TEMPERATURE).toBe(
      0.7,
    );
    expect(loadEnv({ AI_TEMPERATURE: '' }).AI_TEMPERATURE).toBeUndefined();
    expect(loadEnv({}).AI_TEXT_TEMPERATURE).toBeUndefined();
    expect(() => loadEnv({ AI_TEMPERATURE: '3' })).toThrow();
    expect(() => loadEnv({ AI_TEMPERATURE: 'warm' })).toThrow();
  });
});
