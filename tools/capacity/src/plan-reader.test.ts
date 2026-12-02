import { describe, expect, it } from 'vitest';
import { PlanReader } from './plan-reader.js';

const PLAN = [
  'Limit  (cost=0.43..9.1 rows=50 width=96) (actual time=0.031..0.044 rows=50 loops=1)',
  '  ->  Index Scan using snapshots_2026_11_30_pkey on snapshots_2026_11_30 s_1  (actual time=0.02..0.03 rows=30 loops=1)',
  '  ->  Index Scan using snapshots_2026_12_01_pkey on snapshots_2026_12_01 s_2  (actual time=0.01..0.02 rows=20 loops=1)',
  '  ->  Index Scan using snapshots_2026_09_01_pkey on snapshots_2026_09_01 s_3  (never executed)',
  'Planning Time: 1.250 ms',
  'Execution Time: 0.081 ms',
];

describe('PlanReader', () => {
  it('Counts the partitions a plan scanned', () => {
    expect(new PlanReader().partitionsScanned(PLAN)).toBe(2);
  });

  it('Does not count a partition the plan never executed', () => {
    const plan = ['  ->  Index Scan using snapshots_2026_09_01_pkey on snapshots_2026_09_01 s_1  (never executed)'];

    expect(new PlanReader().partitionsScanned(plan)).toBe(0);
  });

  it('Reads the execution time', () => {
    expect(new PlanReader().executionMs(PLAN)).toBe(0.081);
  });

  it('Counts a partition once when several lines read it', () => {
    const plan = [
      '  ->  Index Scan using snapshots_2026_12_01_pkey on snapshots_2026_12_01 s_1  (actual time=0.02..0.03 rows=30 loops=1)',
      '  ->  Seq Scan on snapshots_2026_12_01 s_1  (actual time=0.01..0.02 rows=20 loops=1)',
    ];

    expect(new PlanReader().partitionsScanned(plan)).toBe(1);
  });

  it('Counts no partitions in an empty plan', () => {
    expect(new PlanReader().partitionsScanned([])).toBe(0);
  });

  it('Has no execution time in a plan without the line', () => {
    expect(new PlanReader().executionMs(['Planning Time: 1.250 ms'])).toBeNaN();
  });

  it('Reads an execution time in whole milliseconds', () => {
    expect(new PlanReader().executionMs(['Execution Time: 12 ms'])).toBe(12);
  });
});
