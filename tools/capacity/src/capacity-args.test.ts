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
    const args = new CapacityArgs().parse([
      '--database-url', 'postgresql://u:p@db:5432/x',
      '--api-url', 'https://host',
      '--source-url', 'https://source',
      '--scale', '0.01',
      '--minutes', '5',
    ]);

    expect(args).toEqual({
      databaseUrl: 'postgresql://u:p@db:5432/x',
      apiUrl: 'https://host',
      sourceUrl: 'https://source',
      scale: 0.01,
      minutes: 5,
    });
  });

  it('A scale of one is accepted', () => {
    expect(new CapacityArgs().parse(['--scale', '1']).scale).toBe(1);
  });

  it.each(['2', '0', '-1', 'abc'])('A scale of %s is refused', (scale) => {
    expect(() => new CapacityArgs().parse(['--scale', scale])).toThrow('--scale');
  });

  it.each(['0', '-5', 'abc'])('Minutes of %s are refused', (minutes) => {
    expect(() => new CapacityArgs().parse(['--minutes', minutes])).toThrow('--minutes');
  });

  it('An unknown option is rejected', () => {
    expect(() => new CapacityArgs().parse(['--scal', '1'])).toThrow('--scal');
  });
});
