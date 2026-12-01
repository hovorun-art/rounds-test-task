export type DiffSegment = { type: 'same' | 'removed' | 'added'; text: string };

function words(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

/** The words of `before` and `after` as runs of common, removed and added words (longest common subsequence). */
export function diffWords(before: string, after: string): DiffSegment[] {
  const a = words(before);
  const b = words(after);
  // common[i][j]: the length of the longest common subsequence of a[i..] and b[j..]
  const rows = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  const common = (i: number, j: number): number => rows[i]![j]!;
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      rows[i]![j] = a[i] === b[j] ? common(i + 1, j + 1) + 1 : Math.max(common(i + 1, j), common(i, j + 1));
    }
  }

  const segments: DiffSegment[] = [];
  const push = (type: DiffSegment['type'], word: string) => {
    const last = segments.at(-1);
    if (last?.type === type) last.text += ` ${word}`;
    else segments.push({ type, text: word });
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      push('same', a[i++]!);
      j++;
    } else if (j === b.length || (i < a.length && common(i + 1, j) >= common(i, j + 1))) {
      push('removed', a[i++]!);
    } else {
      push('added', b[j++]!);
    }
  }
  return segments;
}

const CONTEXT_WORDS = 8;

/** The diff without the long stretches of unchanged words: only a few words are kept around each change. */
export function abridge(segments: DiffSegment[]): { segments: DiffSegment[]; trimmed: boolean } {
  let trimmed = false;
  const abridged = segments.map((segment, index): DiffSegment => {
    if (segment.type !== 'same' || segments.length === 1) return segment;
    const list = words(segment.text);
    const first = index === 0;
    const last = index === segments.length - 1;
    let text = segment.text;
    if (first && list.length > CONTEXT_WORDS) text = `… ${list.slice(-CONTEXT_WORDS).join(' ')}`;
    else if (last && list.length > CONTEXT_WORDS) text = `${list.slice(0, CONTEXT_WORDS).join(' ')} …`;
    else if (!first && !last && list.length > 2 * CONTEXT_WORDS) {
      text = `${list.slice(0, CONTEXT_WORDS).join(' ')} … ${list.slice(-CONTEXT_WORDS).join(' ')}`;
    }
    trimmed ||= text !== segment.text;
    return { type: 'same', text };
  });
  return { segments: abridged, trimmed };
}
