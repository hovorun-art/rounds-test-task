import { parseArgs } from 'node:util';

export interface CapacityOptions {
  /** Part of the full volume of 6,000 competitors, above 0 up to 1. */
  scale: number;
  /** Minutes the server runs after the seed. */
  minutes: number;
}

/**
 * The command line of `npm run capacity:check`. It runs on the machine that has the Compose stack: the database, the
 * server and the source are the stack's own, so their addresses are not options.
 */
export class CapacityArgs {
  parse(argv: string[]): CapacityOptions {
    const { values } = parseArgs({
      args: argv,
      options: {
        scale: { type: 'string', default: '1' },
        minutes: { type: 'string', default: '15' },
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
    return { scale, minutes };
  }
}
