import { describe, expect, it } from 'vitest';
// Internal module on purpose: this guards our pnpm patch of matrix-bot-sdk
// (patches/matrix-bot-sdk@0.8.0.patch). It must still apply after an upgrade.
import { RustEngine } from 'matrix-bot-sdk/lib/e2ee/RustEngine.js';

const bot = '@postomat:localhost';
const invitee = '@lisa:localhost';

/**
 * Runs RustEngine.prepareEncrypt against a fake client and Olm machine and
 * returns the users the room key was shared with and the users tracked for
 * key queries. The fake DM has the bot joined and the person only invited,
 * like a room the bot has just created with getOrCreateDm.
 */
async function shareKeyIn(historyVisibility?: string) {
  const members: Record<string, string[]> = { join: [bot], invite: [invitee] };
  const client = {
    getJoinedRoomMembers: async () => members['join'],
    getRoomMembersByMembership: async (_room: string, m: string) =>
      (members[m] ?? []).map((u) => ({ membershipFor: u })),
  };
  const tracked: string[] = [];
  const sharedWith: string[] = [];
  const machine = {
    updateTrackedUsers: async (users: { toString(): string }[]) => {
      tracked.push(...users.map(String));
    },
    outgoingRequests: async () => [],
    getMissingSessions: async () => undefined,
    shareRoomKey: async (_room: unknown, users: { toString(): string }[]) => {
      sharedWith.push(...users.map(String));
      return [];
    },
  };
  const engine = new RustEngine(machine as never, client as never);
  await engine.prepareEncrypt('!dm:localhost', {
    algorithm: 'm.megolm.v1.aes-sha2',
    historyVisibility,
  } as never);
  return { tracked, sharedWith };
}

describe('room key sharing (patched matrix-bot-sdk)', () => {
  it('queries device keys of newly tracked users before claiming sessions', async () => {
    // Unpatched, getMissingSessions waited 5 s per membership event for a key
    // query that had not been sent yet (the slow first DM reply).
    const calls: string[] = [];
    const client = {
      doRequest: async (_method: string, path: string) => {
        calls.push(path);
        return {};
      },
    };
    const machine = {
      updateTrackedUsers: async () => calls.push('updateTrackedUsers'),
      outgoingRequests: async () => [
        { id: 'q1', type: 1 /* KeysQuery */, body: '{"device_keys":{}}' },
      ],
      markRequestAsSent: async () => undefined,
      getMissingSessions: async () => {
        calls.push('getMissingSessions');
        return undefined;
      },
    };
    const engine = new RustEngine(machine as never, client as never);
    await engine.addTrackedUsers([invitee]);
    expect(calls).toEqual([
      'updateTrackedUsers',
      '/_matrix/client/v3/keys/query',
      'getMissingSessions',
    ]);
  });

  it.each(['shared', 'invited', 'world_readable'])(
    'shares the key with invited members (history visibility %s)',
    async (vis) => {
      const { tracked, sharedWith } = await shareKeyIn(vis);
      expect(sharedWith.sort()).toEqual([invitee, bot].sort());
      expect(tracked).toContain(invitee);
    },
  );

  it.each(['joined', undefined])(
    'shares only with joined members (history visibility %s)',
    async (vis) => {
      const { sharedWith } = await shareKeyIn(vis);
      expect(sharedWith).toEqual([bot]);
    },
  );
});
