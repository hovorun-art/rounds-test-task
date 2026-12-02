import { describe, expect, it } from 'vitest';
import { CapacityArgs } from './capacity-args.js';

describe('CapacityArgs', () => {
  it('Defaults are the full volume for fifteen minutes', () => {
    const args = new CapacityArgs().parse([]);

    expect(args).toEqual({ scale: 1, minutes: 15, urls: null });
  });

  it('Options override the defaults', () => {
    const args = new CapacityArgs().parse(['--scale', '0.01', '--minutes', '5']);

    expect(args).toEqual({ scale: 0.01, minutes: 5, urls: null });
  });

  it('A scale of one is accepted', () => {
    expect(new CapacityArgs().parse(['--scale', '1']).scale).toBe(1);
  });

  it.each(['2', '0', '-1', 'abc', 'Infinity'])('A scale of %s is refused', (scale) => {
    expect(() => new CapacityArgs().parse(['--scale', scale])).toThrow('--scale');
  });

  it.each(['0', '-5', 'abc', 'Infinity'])('Minutes of %s are refused', (minutes) => {
    expect(() => new CapacityArgs().parse(['--minutes', minutes])).toThrow('--minutes');
  });

  it('The URLs of a running stack are taken, without a trailing slash', () => {
    const args = new CapacityArgs().parse([
      '--database-url',
      'postgresql://user:pass@db.example:5432/pulse',
      '--api-url',
      'https://pulse.example/',
      '--source-url',
      'http://127.0.0.1:4003/',
    ]);

    expect(args.urls).toEqual({
      databaseUrl: 'postgresql://user:pass@db.example:5432/pulse',
      apiUrl: 'https://pulse.example',
      sourceUrl: 'http://127.0.0.1:4003',
    });
  });

  it.each([
    [['--api-url', 'https://pulse.example']],
    [['--database-url', 'postgresql://db.example/pulse', '--source-url', 'http://127.0.0.1:4003']],
  ])('URLs given only in part are refused: %j', (argv) => {
    expect(() => new CapacityArgs().parse(argv)).toThrow('--database-url, --api-url and --source-url go together');
  });

  it('An unknown option is rejected', () => {
    expect(() => new CapacityArgs().parse(['--scal', '1'])).toThrow('--scal');
  });
});
