import type { RunMeasurements, Snapshot, TableSize } from './measurements.js';
import type { SeedResult } from './seeder.js';

export interface ReportInput {
  seed: SeedResult;
  before: Snapshot;
  after: Snapshot;
  run: RunMeasurements;
  minutes: number;
  midnight: Date;
}

/** The text `capacity:check` prints: what the run measured, one section for each thing the design promises. */
export class CapacityReport {
  format(input: ReportInput): string {
    const { run } = input;
    return [
      `Seeded ${input.seed.competitors} competitors, ${input.seed.states} listing states, ${input.seed.polls} polls, ${input.seed.summaries} summaries`,
      this.section('Polling evenness', [
        `polls a minute (whole minutes): min ${run.pollsPerMinute.min}, mean ${run.pollsPerMinute.mean.toFixed(1)}, max ${run.pollsPerMinute.max}`,
        `competitors by polls in the run: ${run.pollsPerCompetitor.map((row) => `${row.polls} poll(s): ${row.competitors}`).join(', ')}; never polled: ${run.notPolled}`,
        `most overdue competitor: last polled ${run.overdueSeconds.toFixed(0)} s before the end`,
      ]),
      this.section('Budget', [
        `requests to the source: ${run.requests.total} of ${run.requests.budget} the rate allows in ${input.minutes} min (${((100 * run.requests.total) / run.requests.budget).toFixed(0)}%)`,
        `by status: ${this.pairs(run.requests.byStatus)}`,
      ]),
      this.section(`The day dropped at ${input.midnight.toISOString()}`, [
        `partitions before: ${this.range(input.before.partitions)}`,
        `partitions after:  ${this.range(input.after.partitions)}`,
        `dropped: ${this.dropped(input.before.partitions, input.after.partitions)}`,
        `summaries left of an expired day: ${run.expiredSummariesLeft}`,
      ]),
      this.section('LLM cap reset', [
        `usage before: ${this.usage(input.before)}`,
        `usage after:  ${this.usage(input.after)}`,
        `summaries written in the run by status: ${this.pairs(run.newSummariesByStatus)}`,
      ]),
      this.section('Table sizes (rows estimated)', run.sizes.map((size) => this.size(size))),
      this.section('Reads through the API (median of 3)', run.apiMs.map((call) => `${call.name}: ${call.medianMs.toFixed(0)} ms`)),
      this.section(
        'Reads in SQL: partitions scanned and time (plans below)',
        run.reads.map((read) => `${read.name}: ${read.partitionsScanned} partition(s), ${read.executionMs} ms`),
      ),
      ...run.reads.map((read) => this.section(`Plan: ${read.name}`, read.plan)),
    ].join('\n\n');
  }

  private section(title: string, lines: string[]): string {
    return [`== ${title}`, ...lines.map((line) => `  ${line}`)].join('\n');
  }

  private pairs(counts: Record<string, number>): string {
    return Object.entries(counts).map(([key, count]) => `${key}: ${count}`).join(', ') || 'none';
  }

  private range(partitions: string[]): string {
    return partitions.length === 0 ? 'none' : `${partitions.length} (${partitions[0]} to ${partitions[partitions.length - 1]})`;
  }

  private dropped(before: string[], after: string[]): string {
    return before.filter((name) => !after.includes(name)).join(', ') || 'none';
  }

  private usage(snapshot: Snapshot): string {
    return snapshot.llmUsage.map((row) => `${row.day}: ${row.calls} calls`).join(', ') || 'none';
  }

  private size(size: TableSize): string {
    return `${size.name}: ${size.rows} rows, data ${this.bytes(size.dataBytes)}, indexes ${this.bytes(size.indexBytes)}`;
  }

  private bytes(value: number): string {
    return value >= 2 ** 30 ? `${(value / 2 ** 30).toFixed(1)} GB` : `${(value / 2 ** 20).toFixed(0)} MB`;
  }
}
