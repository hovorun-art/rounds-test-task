import { describe, expect, it } from 'vitest';
import { abridge, diffWords } from './word-diff';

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
    expect(diffWords('Free forever', '')).toEqual([{ type: 'removed', text: 'Free forever' }]);
  });

  it('marks a whole added text', () => {
    expect(diffWords('', 'Free forever')).toEqual([{ type: 'added', text: 'Free forever' }]);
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

  it('gives one same segment for identical texts', () => {
    expect(diffWords('Track deals.', 'Track deals.')).toEqual([{ type: 'same', text: 'Track deals.' }]);
  });

  it('gives no segments for two empty texts', () => {
    expect(diffWords('', '')).toEqual([]);
  });

  it('ignores repeated and extra whitespace', () => {
    expect(diffWords('  Track   deals. ', 'Track\ndeals.')).toEqual([{ type: 'same', text: 'Track deals.' }]);
  });

  it('marks a word removed from the middle', () => {
    expect(diffWords('a b c', 'a c')).toEqual([
      { type: 'same', text: 'a' },
      { type: 'removed', text: 'b' },
      { type: 'same', text: 'c' },
    ]);
  });

  it('marks a word added at the start', () => {
    expect(diffWords('b c', 'a b c')).toEqual([
      { type: 'added', text: 'a' },
      { type: 'same', text: 'b c' },
    ]);
  });
});

describe('abridge', () => {
  it('keeps a short diff as it is', () => {
    const segments = diffWords('a b c', 'a x c');

    expect(abridge(segments)).toEqual({ segments, trimmed: false });
  });

  it('keeps the last words before the first change and the first words after the last', () => {
    const segments = [
      { type: 'same' as const, text: 'a1 a2 a3 a4 a5 a6 a7 a8 a9 a10 a11 a12' },
      { type: 'added' as const, text: 'new' },
      { type: 'same' as const, text: 'b1 b2 b3 b4 b5 b6 b7 b8 b9 b10 b11 b12' },
    ];

    expect(abridge(segments)).toEqual({
      trimmed: true,
      segments: [
        { type: 'same', text: '… a5 a6 a7 a8 a9 a10 a11 a12' },
        { type: 'added', text: 'new' },
        { type: 'same', text: 'b1 b2 b3 b4 b5 b6 b7 b8 …' },
      ],
    });
  });

  it('keeps a first run of exactly 8 common words', () => {
    const segments = [
      { type: 'same' as const, text: 'a1 a2 a3 a4 a5 a6 a7 a8' },
      { type: 'added' as const, text: 'new' },
    ];

    expect(abridge(segments)).toEqual({ segments, trimmed: false });
  });

  it('cuts a first run of 9 common words', () => {
    const segments = [
      { type: 'same' as const, text: 'a1 a2 a3 a4 a5 a6 a7 a8 a9' },
      { type: 'added' as const, text: 'new' },
    ];

    expect(abridge(segments)).toEqual({
      trimmed: true,
      segments: [
        { type: 'same', text: '… a2 a3 a4 a5 a6 a7 a8 a9' },
        { type: 'added', text: 'new' },
      ],
    });
  });

  it('keeps a last run of exactly 8 common words', () => {
    const segments = [
      { type: 'added' as const, text: 'new' },
      { type: 'same' as const, text: 'b1 b2 b3 b4 b5 b6 b7 b8' },
    ];

    expect(abridge(segments)).toEqual({ segments, trimmed: false });
  });

  it('cuts a last run of 9 common words', () => {
    const segments = [
      { type: 'added' as const, text: 'new' },
      { type: 'same' as const, text: 'b1 b2 b3 b4 b5 b6 b7 b8 b9' },
    ];

    expect(abridge(segments)).toEqual({
      trimmed: true,
      segments: [
        { type: 'added', text: 'new' },
        { type: 'same', text: 'b1 b2 b3 b4 b5 b6 b7 b8 …' },
      ],
    });
  });

  it('keeps a middle run of exactly 16 common words', () => {
    const segments = [
      { type: 'removed' as const, text: 'old' },
      { type: 'same' as const, text: 'm1 m2 m3 m4 m5 m6 m7 m8 m9 m10 m11 m12 m13 m14 m15 m16' },
      { type: 'added' as const, text: 'new' },
    ];

    expect(abridge(segments)).toEqual({ segments, trimmed: false });
  });

  it('cuts a middle run of 17 common words', () => {
    const segments = [
      { type: 'removed' as const, text: 'old' },
      { type: 'same' as const, text: 'm1 m2 m3 m4 m5 m6 m7 m8 m9 m10 m11 m12 m13 m14 m15 m16 m17' },
      { type: 'added' as const, text: 'new' },
    ];

    expect(abridge(segments)).toEqual({
      trimmed: true,
      segments: [
        { type: 'removed', text: 'old' },
        { type: 'same', text: 'm1 m2 m3 m4 m5 m6 m7 m8 … m10 m11 m12 m13 m14 m15 m16 m17' },
        { type: 'added', text: 'new' },
      ],
    });
  });

  it('keeps a diff of one long run of common words as it is', () => {
    const segments = [{ type: 'same' as const, text: 'w1 w2 w3 w4 w5 w6 w7 w8 w9 w10 w11 w12 w13 w14 w15 w16 w17 w18 w19 w20' }];

    expect(abridge(segments)).toEqual({ segments, trimmed: false });
  });

  it('cuts the middle of a long run of common words between two changes', () => {
    const segments = [
      { type: 'removed' as const, text: 'old' },
      { type: 'same' as const, text: 'm1 m2 m3 m4 m5 m6 m7 m8 m9 m10 m11 m12 m13 m14 m15 m16 m17 m18' },
      { type: 'added' as const, text: 'new' },
    ];

    expect(abridge(segments)).toEqual({
      trimmed: true,
      segments: [
        { type: 'removed', text: 'old' },
        { type: 'same', text: 'm1 m2 m3 m4 m5 m6 m7 m8 … m11 m12 m13 m14 m15 m16 m17 m18' },
        { type: 'added', text: 'new' },
      ],
    });
  });
});
