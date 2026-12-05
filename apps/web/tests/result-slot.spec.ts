import { decisionKeys, resultSlot } from '../app/components/result-slot';

// QA regression: after „Änderung anfragen“ / „Verwerfen“ the form disappears
// with the status change, so its success message must move elsewhere.
describe('resultSlot', () => {
  it('keeps results next to their form while the form is shown', () => {
    expect(resultSlot('request_change', 'zur_freigabe')).toBe('form');
    expect(resultSlot('discard', 'zur_freigabe')).toBe('form');
    expect(resultSlot('discard', 'aenderung_gewuenscht')).toBe('form');
    expect(resultSlot('banner_color', 'geplant')).toBe('form');
  });

  it('moves the result to the decision card once the form is gone', () => {
    expect(resultSlot('request_change', 'aenderung_gewuenscht')).toBe(
      'decision',
    );
    expect(resultSlot('discard', 'verworfen')).toBe('decision');
    expect(decisionKeys('verworfen')).toEqual(['request_change', 'discard']);
    expect(decisionKeys('zur_freigabe')).toEqual([]);
  });
});
