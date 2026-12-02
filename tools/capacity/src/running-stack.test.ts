import { describe, expect, it, vi } from 'vitest';
import { RunningStack } from './running-stack.js';

const URLS = { databaseUrl: 'postgresql://db.example/pulse', apiUrl: 'https://pulse.example', sourceUrl: 'http://127.0.0.1:4003' };

function aStack(answers: Array<boolean | 'down'>) {
  const fetch = vi.fn();
  for (const answer of answers) {
    if (answer === 'down') {
      fetch.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    } else {
      fetch.mockResolvedValueOnce({ ok: answer });
    }
  }
  const print = vi.fn();
  const sleep = vi.fn().mockResolvedValue(undefined);
  return { stack: new RunningStack({ print, fetch, sleep }, URLS), fetch, print, sleep };
}

describe('RunningStack', () => {
  it('Start prints the clock the server and the source must be started with', async () => {
    const { stack, print } = aStack([true, true]);

    await stack.start({ clockStart: new Date('2026-12-02T23:58:00.000Z') });

    expect(print).toHaveBeenCalledWith(
      'Start the capacity source (npm run source -w tools/capacity) with CLOCK_START=2026-12-02T23:58:00.000Z CLOCK_SPEED=1',
    );
    expect(print).toHaveBeenCalledWith(
      'Start the server with CLOCK_START=2026-12-02T23:58:00.000Z CLOCK_SPEED=1 and LISTING_SOURCE_BASE_URL set to that source',
    );
  });

  it('Start resolves once the server and the source both answer their health', async () => {
    const { stack, fetch, sleep } = aStack(['down', false, true, true]);

    await stack.start({ clockStart: new Date('2026-12-02T23:58:00.000Z') });

    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      'https://pulse.example/api/health',
      'https://pulse.example/api/health',
      'https://pulse.example/api/health',
      'http://127.0.0.1:4003/health',
    ]);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('Prepare and stop leave the running stack alone', async () => {
    const { stack, fetch, print } = aStack([]);

    await stack.prepare();
    await stack.stop();

    expect(fetch).not.toHaveBeenCalled();
    expect(print).toHaveBeenCalledWith(
      'Stop the server and the capacity source now: the seeded competitors must not be polled further',
    );
  });
});
