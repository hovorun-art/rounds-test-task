import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { ServerUnderTest } from './server-under-test.js';

describe('health', () => {
  let server: ServerUnderTest;

  beforeAll(async () => {
    server = await ServerUnderTest.start();
  });

  afterAll(() => server.stop());

  it('Health answers ok', async () => {
    const response = await server.get('/api/health');

    await server.expectHealthOk(response);
  });

  it('Health does not depend on the listing source', async () => {
    // The server under test is configured with a listing source and an LLM that nobody listens on.
    const response = await server.get('/api/health');

    await server.expectHealthOk(response);
  });

  it('Unknown route', async () => {
    const response = await server.get('/api/does-not-exist');

    await server.expectErrorBody(response, 404, 'NOT_FOUND');
  });

  it('Health response has security headers', async () => {
    const response = await server.get('/api/health');

    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });
});
