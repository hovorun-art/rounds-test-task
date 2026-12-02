import { describe, expect, it } from 'vitest';
import { SummaryAnswerCheckImpl } from './summary-answer-check.impl.js';

describe('SummaryAnswerCheckImpl', () => {
  const check = new SummaryAnswerCheckImpl({ maxLength: 10 });

  it('uses a non-empty answer within the length, trimmed', () => {
    expect(check.check({ text: '  New price  ', cutOff: false })).toEqual({ kind: 'USABLE', text: 'New price' });
  });

  it('keeps an answer of exactly the maximum length', () => {
    expect(check.check({ text: '1234567890', cutOff: false })).toEqual({ kind: 'USABLE', text: '1234567890' });
  });

  it('measures the length of the trimmed answer, not the padded one', () => {
    expect(check.check({ text: '  1234567890  ', cutOff: false })).toEqual({ kind: 'USABLE', text: '1234567890' });
  });

  it('rejects an empty answer', () => {
    expect(check.check({ text: '   ', cutOff: false })).toEqual({ kind: 'UNUSABLE' });
  });

  it('rejects a too long answer', () => {
    expect(check.check({ text: '12345678901', cutOff: false })).toEqual({ kind: 'UNUSABLE' });
  });

  it('rejects a cut off answer', () => {
    expect(check.check({ text: 'New pri', cutOff: true })).toEqual({ kind: 'UNUSABLE' });
  });

  it('rejects an empty answer that was cut off', () => {
    expect(check.check({ text: '', cutOff: true })).toEqual({ kind: 'UNUSABLE' });
  });
});
