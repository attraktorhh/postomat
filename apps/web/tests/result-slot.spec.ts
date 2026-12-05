import {
  decisionKeys,
  formVisible,
  resultSlot,
} from '../app/components/result-slot';

// QA regression: after „Änderung anfragen“ / „Verwerfen“ the form disappears
// with the status change, so its success message must move elsewhere.
describe('resultSlot', () => {
  it('keeps results next to their form while the form is shown', () => {
    expect(resultSlot('request_change', 'zur_freigabe')).toBe('form');
    expect(resultSlot('discard', 'zur_freigabe')).toBe('form');
    expect(resultSlot('discard', 'aenderung_gewuenscht')).toBe('form');
    expect(resultSlot('banner_color', 'geplant')).toBe('form');
    expect(resultSlot('discard', 'sammeln')).toBe('form');
  });

  it('is the same rule the editor uses to render the forms', () => {
    expect(formVisible('request_change', 'zur_freigabe')).toBe(true);
    expect(formVisible('request_change', 'aenderung_gewuenscht')).toBe(false);
    expect(formVisible('ask', 'aenderung_gewuenscht')).toBe(true);
    expect(formVisible('discard', 'geplant')).toBe(false);
  });

  it('moves the result to the decision card once the form is gone', () => {
    expect(resultSlot('request_change', 'aenderung_gewuenscht')).toBe(
      'decision',
    );
    expect(resultSlot('discard', 'verworfen')).toBe('decision');
    expect(resultSlot('ask', 'geplant')).toBe('decision');
    expect(decisionKeys('verworfen')).toEqual([
      'request_change',
      'ask',
      'discard',
    ]);
    expect(decisionKeys('aenderung_gewuenscht')).toEqual(['request_change']);
    expect(decisionKeys('zur_freigabe')).toEqual([]);
  });
});
