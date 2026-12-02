import { describe, expect, it } from 'vitest';
import type { RunMeasurements, Snapshot } from './measurements.js';
import { CapacityReport, type ReportInput } from './report.js';

const aRun = (fields: Partial<RunMeasurements> = {}): RunMeasurements => ({
  pollsPerMinute: { min: 290, mean: 299.5, max: 310 },
  pollsPerCompetitor: [{ polls: 3, competitors: 10 }],
  notPolled: 0,
  overdueSeconds: 1200.4,
  requests: { total: 450, byStatus: { '200': 440, '429': 10 }, budget: 900 },
  newSummariesByStatus: { DONE: 4 },
  expiredSummariesLeft: 0,
  sizes: [],
  reads: [],
  apiMs: [],
  ...fields,
});

const aSnapshot = (fields: Partial<Snapshot> = {}): Snapshot => ({
  partitions: ['snapshots_2026_09_02'],
  llmUsage: [{ day: '2026-12-01', calls: 7 }],
  ...fields,
});

const aReportInput = (fields: Partial<ReportInput> = {}): ReportInput => ({
  seed: { competitors: 2, states: 3, polls: 4, summaries: 5 },
  before: aSnapshot(),
  after: aSnapshot(),
  run: aRun(),
  minutes: 15,
  midnight: new Date('2026-12-02T00:00:00.000Z'),
  ...fields,
});

const format = (fields: Partial<ReportInput> = {}) => new CapacityReport().format(aReportInput(fields));

describe('CapacityReport', () => {
  it('states what was seeded', () => {
    expect(format()).toContain('Seeded 2 competitors, 3 listing states, 4 polls, 5 summaries');
  });

  it('shows the requests as a percent of the budget', () => {
    expect(format()).toContain('requests to the source: 450 of 900 the rate allows in 15 min (50%)');
  });

  it('shows the requests by status', () => {
    expect(format()).toContain('by status: 200: 440, 429: 10');
  });

  it('says none when no request has a status', () => {
    const report = format({ run: aRun({ requests: { total: 0, byStatus: {}, budget: 900 } }) });

    expect(report).toContain('by status: none');
  });

  it('says none when no summary was written in the run', () => {
    expect(format({ run: aRun({ newSummariesByStatus: {} }) })).toContain('summaries written in the run by status: none');
  });

  it('says none when there is no LLM usage', () => {
    const report = format({ before: aSnapshot({ llmUsage: [] }) });

    expect(report).toContain('usage before: none');
  });

  it('shows the LLM usage by day', () => {
    expect(format()).toContain('usage after:  2026-12-01: 7 calls');
  });

  it('shows the range of partitions', () => {
    const report = format({ before: aSnapshot({ partitions: ['snapshots_2026_09_01', 'snapshots_2026_09_02'] }) });

    expect(report).toContain('partitions before: 2 (snapshots_2026_09_01 to snapshots_2026_09_02)');
  });

  it('says none when there are no partitions', () => {
    expect(format({ after: aSnapshot({ partitions: [] }) })).toContain('partitions after:  none');
  });

  it('names the partitions dropped in the run', () => {
    const report = format({ before: aSnapshot({ partitions: ['snapshots_2026_09_01', 'snapshots_2026_09_02'] }) });

    expect(report).toContain('dropped: snapshots_2026_09_01');
  });

  it('says none when no partition was dropped', () => {
    expect(format()).toContain('dropped: none');
  });

  it('shows a size below a gigabyte in megabytes', () => {
    const run = aRun({ sizes: [{ name: 'snapshots', rows: 100, dataBytes: 2 ** 30 - 1, indexBytes: 5 * 2 ** 20 }] });

    expect(format({ run })).toContain('snapshots: 100 rows, data 1024 MB, indexes 5 MB');
  });

  it('shows a size from a gigabyte in gigabytes', () => {
    const run = aRun({ sizes: [{ name: 'snapshots', rows: 100, dataBytes: 2 ** 30, indexBytes: 3 * 2 ** 29 }] });

    expect(format({ run })).toContain('snapshots: 100 rows, data 1.0 GB, indexes 1.5 GB');
  });

  it('has one plan section for each read', () => {
    const reads = [
      { name: 'List', plan: ['Seq Scan'], partitionsScanned: 1, executionMs: 2 },
      { name: 'Timeline', plan: ['Index Scan'], partitionsScanned: 3, executionMs: 4 },
    ];

    const report = format({ run: aRun({ reads }) });

    expect(report).toContain('== Plan: List\n  Seq Scan');
    expect(report).toContain('== Plan: Timeline\n  Index Scan');
    expect(report).toContain('Timeline: 3 partition(s), 4 ms');
  });
});
