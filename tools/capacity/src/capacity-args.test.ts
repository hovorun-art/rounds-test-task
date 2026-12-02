import { describe, expect, it } from 'vitest';
import { CapacityArgs } from './capacity-args.js';

describe('CapacityArgs', () => {
  it('Defaults are the full volume for fifteen minutes', () => {
    const args = new CapacityArgs().parse([]);

    expect(args).toEqual({ scale: 1, minutes: 15 });
  });

  it('Options override the defaults', () => {
    const args = new CapacityArgs().parse(['--scale', '0.01', '--minutes', '5']);

    expect(args).toEqual({ scale: 0.01, minutes: 5 });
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

  it.each(['--database-url', '--api-url', '--source-url'])('The option %s is gone: the stack decides where everything runs', (option) => {
    expect(() => new CapacityArgs().parse([option, 'http://elsewhere'])).toThrow(option);
  });

  it('An unknown option is rejected', () => {
    expect(() => new CapacityArgs().parse(['--scal', '1'])).toThrow('--scal');
  });
});
