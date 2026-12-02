import { describe, expect, it } from 'vitest';
import { CapacityArgs } from './capacity-args.js';

describe('CapacityArgs', () => {
  it('Defaults are the local Compose stack at the full volume', () => {
    const args = new CapacityArgs().parse([]);

    expect(args).toEqual({
      databaseUrl: 'postgresql://competitor_pulse:competitor_pulse@localhost:54320/competitor_pulse',
      apiUrl: 'http://localhost:3000',
      sourceUrl: 'http://localhost:4003',
      scale: 1,
      minutes: 15,
    });
  });

  it('Options override the defaults', () => {
    const args = new CapacityArgs().parse(['--database-url', 'postgresql://u:p@db:5432/x', '--api-url', 'https://host', '--scale', '0.01']);

    expect(args).toMatchObject({ databaseUrl: 'postgresql://u:p@db:5432/x', apiUrl: 'https://host', scale: 0.01 });
  });

  it('A scale above one is refused', () => {
    expect(() => new CapacityArgs().parse(['--scale', '2'])).toThrow('--scale');
  });
});
