import { describe, expect, it } from 'vitest';
import { decisionNote } from '../app/server/errors';

// QA (D): the decision card was empty for drafts, approved and discarded
// posts – it must still say who acts next, or that nothing is left to do.
describe('decisionNote', () => {
  it('says the author still has to submit a draft', () => {
    expect(decisionNote('sammeln', { author: 'lena' })).toMatch(
      /@lena hat ihn noch nicht ans Medienteam geschickt.*Freigeben geht erst danach/,
    );
  });

  it('names approver, the real channels and the DM to the author', () => {
    expect(
      decisionNote('geplant', {
        author: 'lena',
        approvedBy: 'kai',
        autoNames: 'Website und Wiki',
        copyNames: 'Meetup und Instagram',
      }),
    ).toBe(
      'Freigegeben von @kai. Website und Wiki veröffentlicht Postomat. Meetup und Instagram postet jemand aus dem Medienteam selbst über die Kopierhilfe (siehe „Status der Kanäle“). @lena bekommt die Links per DM.',
    );
  });

  it('leaves out channel groups that do not exist', () => {
    const text = decisionNote('geplant', {
      author: 'lena',
      approvedBy: 'kai',
      autoNames: 'Website',
    });
    expect(text).toBe(
      'Freigegeben von @kai. Website veröffentlicht Postomat. @lena bekommt die Links per DM.',
    );
  });

  it('names who discarded and that nothing is left to do', () => {
    expect(
      decisionNote('verworfen', { author: 'lena', discardedBy: 'kai' }),
    ).toBe(
      'Verworfen von @kai – wird nicht veröffentlicht. Hier ist nichts mehr zu tun.',
    );
  });

  it('leaves states with their own buttons alone', () => {
    expect(decisionNote('zur_freigabe', { author: 'lena' })).toBeNull();
    expect(decisionNote('aenderung_gewuenscht', { author: 'lena' })).toBeNull();
  });
});
