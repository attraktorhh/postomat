import { describe, expect, it, vi } from 'vitest';
import { createDb } from '../src/client.ts';

// QA: stopping Postgres crashed the web app and the bot – an idle pool
// client emitted 'error' on a pool without a listener.
describe('createDb', () => {
  it('survives a lost idle connection', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { pool, close } = createDb('postgres://nobody@127.0.0.1:1/none');
    expect(() =>
      pool.emit('error', new Error('terminating connection'), undefined),
    ).not.toThrow();
    expect(log).toHaveBeenCalledWith(
      '[db] idle connection lost: terminating connection',
    );
    log.mockRestore();
    await close();
  });
});
