import { parseArgs } from 'node:util';
import type { CapacityUrls } from './capacity-stack.js';

export interface CapacityOptions {
  /** Part of the full volume of 6,000 competitors, above 0 up to 1. */
  scale: number;
  /** Minutes the server runs after the seed. */
  minutes: number;
  /** A stack that already runs (a deployed host); none: the runner starts the Compose stack of this machine. */
  urls: CapacityUrls | null;
}

/** The command line of `npm run capacity:check`. */
export class CapacityArgs {
  parse(argv: string[]): CapacityOptions {
    const { values } = parseArgs({
      args: argv,
      options: {
        scale: { type: 'string', default: '1' },
        minutes: { type: 'string', default: '15' },
        'database-url': { type: 'string' },
        'api-url': { type: 'string' },
        'source-url': { type: 'string' },
      },
    });
    const scale = Number(values.scale);
    const minutes = Number(values.minutes);
    if (!(Number.isFinite(scale) && scale > 0 && scale <= 1)) {
      throw new Error('--scale must be above 0 and at most 1');
    }
    if (!(Number.isFinite(minutes) && minutes > 0)) {
      throw new Error('--minutes must be above 0');
    }
    const databaseUrl = values['database-url'];
    const apiUrl = values['api-url'];
    const sourceUrl = values['source-url'];
    if (databaseUrl === undefined && apiUrl === undefined && sourceUrl === undefined) {
      return { scale, minutes, urls: null };
    }
    if (databaseUrl === undefined || apiUrl === undefined || sourceUrl === undefined) {
      throw new Error('--database-url, --api-url and --source-url go together');
    }
    return { scale, minutes, urls: { databaseUrl, apiUrl: this.trimmed(apiUrl), sourceUrl: this.trimmed(sourceUrl) } };
  }

  private trimmed(url: string): string {
    return url.replace(/\/+$/, '');
  }
}
