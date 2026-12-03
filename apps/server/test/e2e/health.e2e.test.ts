import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { ServerUnderTest } from './server-under-test.js';

describe('health', () => {
  let server: ServerUnderTest;

  beforeAll(async () => {
    server = await ServerUnderTest.start();
  });

  afterAll(() => server.stop());

  // The server under test has an LLM that nobody listens on and a listing source that is never asked.
  it('Health answers ok (Health does not depend on the LLM)', async () => {
    const response = await server.get('/api/health');

    await server.expectHealthOk(response);
  });

  it('Health does not depend on the listing source', async () => {
    const response = await server.get('/api/health');

    await server.expectHealthOk(response);
    expect(server.listingSource.fetch).not.toHaveBeenCalled();
  });

  it('Unknown route', async () => {
    const response = await server.get('/api/does-not-exist');

    await server.expectErrorBody(response, 404, 'NOT_FOUND');
  });

  it.each(['/api/health', '/api/does-not-exist'])('Health response has security headers: %s', async (path) => {
    const response = await server.get(path);

    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });
});
