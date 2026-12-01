import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { testServer } from './test-server';

// Times are shown in the viewer's local time; the tests read them in UTC.
process.env.TZ = 'UTC';

beforeAll(() => testServer.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  cleanup();
  testServer.resetHandlers();
});
afterAll(() => testServer.close());
