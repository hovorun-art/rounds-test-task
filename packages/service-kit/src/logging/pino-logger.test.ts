import { afterEach, describe, expect, it, vi } from 'vitest';
import { PinoLogger } from './pino-logger.js';

/** The JSON lines the logger wrote to stdout. */
function linesWritten(write: { mock: { calls: unknown[][] } }) {
  return write.mock.calls.map(([line]) => JSON.parse(String(line)));
}

describe('PinoLogger', () => {
  afterEach(() => vi.restoreAllMocks());

  it('writes info as one JSON line with the message and the details', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

    new PinoLogger({ level: 'info' }).info({ message: 'Server listening', details: { port: 3000 } });

    expect(linesWritten(write)).toMatchObject([{ level: 30, msg: 'Server listening', port: 3000 }]);
  });

  it('writes an error at the error level', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

    new PinoLogger({ level: 'info' }).error({ message: 'Server failed to start' });

    expect(linesWritten(write)).toMatchObject([{ level: 50, msg: 'Server failed to start' }]);
  });

  it('writes nothing below its level', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

    new PinoLogger({ level: 'error' }).info({ message: 'Server listening' });

    expect(write).not.toHaveBeenCalled();
  });
});
