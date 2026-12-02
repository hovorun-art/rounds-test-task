import { parseArgs } from 'node:util';

export interface CapacityOptions {
  databaseUrl: string;
  apiUrl: string;
  /** Where the capacity source's request counts are read, from this machine. */
  sourceUrl: string;
  /** Part of the full volume of 6,000 competitors, above 0 up to 1. */
  scale: number;
  /** Minutes the server runs after the seed. */
  minutes: number;
}

/** The command line of `npm run capacity:check`; the defaults are the local Compose stack at the full volume. */
export class CapacityArgs {
  parse(argv: string[]): CapacityOptions {
    const { values } = parseArgs({
      args: argv,
      options: {
        'database-url': { type: 'string', default: 'postgresql://competitor_pulse:competitor_pulse@localhost:54320/competitor_pulse' },
        'api-url': { type: 'string', default: 'http://localhost:3000' },
        'source-url': { type: 'string', default: 'http://localhost:4003' },
        scale: { type: 'string', default: '1' },
        minutes: { type: 'string', default: '15' },
      },
    });
    const scale = Number(values.scale);
    const minutes = Number(values.minutes);
    if (!(scale > 0 && scale <= 1)) {
      throw new Error('--scale must be above 0 and at most 1');
    }
    if (!(minutes > 0)) {
      throw new Error('--minutes must be above 0');
    }
    return {
      databaseUrl: values['database-url'],
      apiUrl: values['api-url'],
      sourceUrl: values['source-url'],
      scale,
      minutes,
    };
  }
}
