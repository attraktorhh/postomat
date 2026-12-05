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

  it('names approver, copy channels and the DM to the author', () => {
    const text = decisionNote('geplant', { author: 'lena', approvedBy: 'kai' });
    expect(text).toContain('Freigegeben von @kai');
    expect(text).toContain('Kopierhilfe');
    expect(text).toContain('@lena bekommt die Links per DM');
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
