import { describe, expect, it } from 'vitest';
import { diffWords } from './word-diff';

describe('diffWords', () => {
  it('A change shows before and after: replaced words are marked removed and added', () => {
    const segments = diffWords('Simple CRM for small teams', 'Simple CRM for every team');

    expect(segments).toEqual([
      { type: 'same', text: 'Simple CRM for' },
      { type: 'removed', text: 'small teams' },
      { type: 'added', text: 'every team' },
    ]);
  });

  it('marks words added at the end', () => {
    const segments = diffWords('Track deals.', 'Track deals. Now syncs with Gmail.');

    expect(segments).toEqual([
      { type: 'same', text: 'Track deals.' },
      { type: 'added', text: 'Now syncs with Gmail.' },
    ]);
  });

  it('marks a whole removed text', () => {
    const segments = diffWords('Free forever', '');

    expect(segments).toEqual([{ type: 'removed', text: 'Free forever' }]);
  });

  it('keeps the common words between two changes', () => {
    const segments = diffWords('a b c d', 'x b c y');

    expect(segments).toEqual([
      { type: 'removed', text: 'a' },
      { type: 'added', text: 'x' },
      { type: 'same', text: 'b c' },
      { type: 'removed', text: 'd' },
      { type: 'added', text: 'y' },
    ]);
  });
});
