import { describe, expect, it } from 'vitest';
import { AddCompetitorRequestSchema, CompetitorListSchema } from './competitor.js';

describe('AddCompetitorRequestSchema', () => {
  it('Surrounding spaces are stripped', () => {
    const request = AddCompetitorRequestSchema.parse({ id: '  acme-crm ' });

    expect(request).toEqual({ id: 'acme-crm' });
  });

  it('Any characters but a slash are accepted', () => {
    const request = AddCompetitorRequestSchema.parse({ id: 'Acme CRM_2.0' });

    expect(request).toEqual({ id: 'Acme CRM_2.0' });
  });

  it.each([['...'], ['a.'], ['Ärger 😀'], ['acme~crm']])('accepts the id %s', (id) => {
    expect(AddCompetitorRequestSchema.parse({ id })).toEqual({ id });
  });

  it('accepts an id of exactly 100 characters', () => {
    const id = 'a'.repeat(100);

    expect(AddCompetitorRequestSchema.parse({ id })).toEqual({ id });
  });

  it('strips the spaces before it counts the 100 characters', () => {
    const id = 'a'.repeat(100);

    expect(AddCompetitorRequestSchema.parse({ id: `  ${id}  ` })).toEqual({ id });
  });

  it.each([
    ['an empty id', { id: '' }],
    ['an id of only spaces', { id: '   ' }],
    ['an id with a slash', { id: 'acme/crm' }],
    ['the id "."', { id: '.' }],
    ['the id ".."', { id: '..' }],
    ['an id with a NUL', { id: 'acme\u0000crm' }],
    ['an id with a tab', { id: 'acme\tcrm' }],
    ['an id with a line break', { id: 'acme\ncrm' }],
    ['the id "." in spaces', { id: ' . ' }],
    ['an id with U+001F', { id: 'acme\u001Fcrm' }],
    ['an id with a DEL', { id: 'acme\u007Fcrm' }],
    ['an id with a lone surrogate', { id: 'acme\uD800crm' }],
    ['an id longer than 100 characters', { id: 'a'.repeat(101) }],
    ['an id that is not a string', { id: 42 }],
    ['a body without an id', {}],
  ])('Invalid id is refused: %s', (_case, body) => {
    const result = AddCompetitorRequestSchema.safeParse(body);

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['id']]);
  });
});

describe('CompetitorListSchema', () => {
  const aCompetitor = (override: Record<string, unknown> = {}) => ({
    id: 'acme-crm',
    createdAt: '2026-12-01T10:00:00.000Z',
    lastPoll: null,
    lastChange: null,
    ...override,
  });
  const aLastChange = (override: Record<string, unknown> = {}) => ({
    fetchedAt: '2026-12-01T10:15:00.000Z',
    summary: null,
    summarySource: null,
    summaryStatus: 'PENDING',
    changes: null,
    ...override,
  });

  it('accepts a list of competitors', () => {
    const list = [aCompetitor()];

    expect(CompetitorListSchema.parse(list)).toEqual(list);
  });

  it('accepts a competitor whose last change has an LLM summary', () => {
    const lastChange = aLastChange({
      summary: 'The tagline now stresses speed.',
      summarySource: 'LLM',
      summaryStatus: 'DONE',
    });
    const list = [aCompetitor({ lastChange })];

    expect(CompetitorListSchema.parse(list)).toEqual(list);
  });

  it('accepts a competitor whose last change was written by code', () => {
    const lastChange = aLastChange({
      summary: 'Price changed from $49/mo to $59/mo. Tagline removed.',
      summarySource: 'CODE',
      summaryStatus: 'DONE',
      changes: ['PRICE_CHANGED', 'TAGLINE_REMOVED'],
    });
    const list = [aCompetitor({ lastChange })];

    expect(CompetitorListSchema.parse(list)).toEqual(list);
  });

  it('rejects a competitor without a last change', () => {
    const result = CompetitorListSchema.safeParse([aCompetitor({ lastChange: undefined })]);

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([[0, 'lastChange']]);
  });

  it.each([
    ['no summary', { summary: undefined }, [0, 'lastChange', 'summary']],
    ['no summary source', { summarySource: undefined }, [0, 'lastChange', 'summarySource']],
    ['no summary status', { summaryStatus: undefined }, [0, 'lastChange', 'summaryStatus']],
    ['a null summary status', { summaryStatus: null }, [0, 'lastChange', 'summaryStatus']],
    ['no change kinds', { changes: undefined }, [0, 'lastChange', 'changes']],
    ['an unknown change kind', { changes: ['PRICE_DOUBLED'] }, [0, 'lastChange', 'changes', 0]],
    ['a fetchedAt that is not UTC', { fetchedAt: '2026-12-01T12:15:00+02:00' }, [0, 'lastChange', 'fetchedAt']],
  ])('rejects a last change with %s', (_case, override, path) => {
    const result = CompetitorListSchema.safeParse([aCompetitor({ lastChange: aLastChange(override) })]);

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([path]);
  });

  it('accepts an empty list', () => {
    expect(CompetitorListSchema.parse([])).toEqual([]);
  });

  it('accepts a competitor whose last poll was listed', () => {
    const lastPoll = { fetchedAt: '2026-12-01T10:15:00.000Z', outcome: 'LISTED', failure: null };
    const list = [{ id: 'acme-crm', createdAt: '2026-12-01T10:00:00.000Z', lastPoll, lastChange: null }];

    expect(CompetitorListSchema.parse(list)).toEqual(list);
  });

  it('accepts a competitor whose last poll failed', () => {
    const lastPoll = {
      fetchedAt: '2026-12-01T10:15:00.000Z',
      outcome: 'FAILED',
      failure: 'TIMEOUT',
    };
    const list = [{ id: 'acme-crm', createdAt: '2026-12-01T10:00:00.000Z', lastPoll, lastChange: null }];

    expect(CompetitorListSchema.parse(list)).toEqual(list);
  });

  it.each([
    [
      'an unknown outcome',
      { fetchedAt: '2026-12-01T10:15:00.000Z', outcome: 'GONE', failure: null },
      [0, 'lastPoll', 'outcome'],
    ],
    [
      'an unknown failure',
      { fetchedAt: '2026-12-01T10:15:00.000Z', outcome: 'FAILED', failure: 'BROKEN' },
      [0, 'lastPoll', 'failure'],
    ],
    ['no last poll at all', undefined, [0, 'lastPoll']],
  ])('rejects %s', (_case, lastPoll, path) => {
    const result = CompetitorListSchema.safeParse([
      { id: 'acme-crm', createdAt: '2026-12-01T10:00:00.000Z', lastPoll, lastChange: null },
    ]);

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([path]);
  });

  it.each([
    ['not an ISO time', 'yesterday'],
    ['not in UTC', '2026-12-01T12:00:00+02:00'],
  ])('rejects a createdAt that is %s', (_case, createdAt) => {
    const result = CompetitorListSchema.safeParse([{ id: 'acme-crm', createdAt, lastPoll: null, lastChange: null }]);

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([[0, 'createdAt']]);
  });
});
