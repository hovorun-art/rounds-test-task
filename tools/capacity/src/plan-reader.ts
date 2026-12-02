/** A day partition's own name: the index names that follow it (`..._pkey`) continue with an underscore. */
const PARTITION = /snapshots_\d{4}_\d{2}_\d{2}(?![\w])/g;

/** Reads what the capacity report needs from the lines of an `EXPLAIN (ANALYZE)` plan. */
export class PlanReader {
  /** Distinct day partitions the plan read: `never executed` ones were pruned while it ran and do not count. */
  partitionsScanned(plan: string[]): number {
    const scanned = new Set<string>();
    for (const line of plan.filter((text) => !text.includes('never executed'))) {
      for (const [name] of line.matchAll(PARTITION)) {
        scanned.add(name);
      }
    }
    return scanned.size;
  }

  executionMs(plan: string[]): number {
    const line = plan.find((text) => text.startsWith('Execution Time:'));
    return Number(/([\d.]+) ms/.exec(line ?? '')?.[1] ?? Number.NaN);
  }
}
