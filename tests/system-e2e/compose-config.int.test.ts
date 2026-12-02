import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv, promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const composeFile = resolve(import.meta.dirname, '../../compose.yaml');
const devEnvFile = resolve(import.meta.dirname, '../../apps/server/dev.env');

async function resolveCompose(overrides: Record<string, string> = {}, profiles: string[] = []) {
  const noOverrides = { COMPOSE_PROJECT_NAME: '', LISTING_SOURCE_BASE_URL: '', LLM_BASE_URL: '', LLM_API_KEY: '', LLM_MODEL: '' };
  const profileArgs = profiles.flatMap((profile) => ['--profile', profile]);
  const args = ['compose', '-f', composeFile, '--env-file', '/dev/null', ...profileArgs, 'config', '--format', 'json'];
  // The clock variables of a capacity run are unset rather than emptied: an empty one would resolve to "", not null.
  const shell = { ...process.env };
  delete shell.CLOCK_START;
  delete shell.CLOCK_SPEED;
  const { stdout } = await promisify(execFile)('docker', args, {
    env: { ...shell, ...noOverrides, ...overrides },
  });
  return JSON.parse(stdout);
}

describe('compose config', () => {
  it('Compose defines every service', async () => {
    const compose = await resolveCompose();

    expect(compose.name).toBe('competitor-pulse');
    expect(Object.keys(compose.services).sort()).toEqual(['listing-source', 'mock-llm', 'postgres', 'server', 'web']);
    expect(compose.services['listing-source'].ports[0].published).toBe('4002');
    expect(compose.services['mock-llm'].ports[0].published).toBe('4001');
  });

  // npm run dev runs the server on the host against this database.
  it('Database is reachable from the host', async () => {
    const compose = await resolveCompose();

    expect(compose.services.postgres.ports[0]).toMatchObject({ target: 5432, published: '54320' });
  });

  it('Dev server settings point at the services npm run dev starts', async () => {
    const { postgres } = (await resolveCompose()).services;

    const devEnv = parseEnv(readFileSync(devEnvFile, 'utf8'));

    expect(postgres.environment).toMatchObject({
      POSTGRES_USER: 'competitor_pulse',
      POSTGRES_PASSWORD: 'competitor_pulse',
      POSTGRES_DB: 'competitor_pulse',
    });
    expect(devEnv).toMatchObject({
      DATABASE_URL: 'postgresql://competitor_pulse:competitor_pulse@localhost:54320/competitor_pulse',
      LISTING_SOURCE_BASE_URL: 'http://localhost:4002',
      LLM_BASE_URL: 'http://localhost:4001/v1',
    });
  });

  it('Every app service is built from the project', async () => {
    const compose = await resolveCompose();

    expect(compose.services).toMatchObject({
      server: { build: { dockerfile: 'apps/server/Dockerfile' } },
      web: { build: { dockerfile: 'apps/web/Dockerfile' } },
      'listing-source': { build: { dockerfile: 'docker/listing-source.Dockerfile' } },
      'mock-llm': { build: { dockerfile: 'docker/mock-llm.Dockerfile' } },
    });
  });

  it('Server starts after the database is ready', async () => {
    const compose = await resolveCompose();

    expect(compose.services.server.depends_on.postgres.condition).toBe('service_healthy');
  });

  it('Defaults use the bundled services', async () => {
    const { server } = (await resolveCompose()).services;

    expect(server.environment.LISTING_SOURCE_BASE_URL).toBe('http://listing-source:4002');
    expect(server.environment.LLM_BASE_URL).toBe('http://mock-llm:4001/v1');
  });

  it('Listing source URL is overridden', async () => {
    const { server } = (await resolveCompose({ LISTING_SOURCE_BASE_URL: 'http://other-source:9000' })).services;

    expect(server.environment.LISTING_SOURCE_BASE_URL).toBe('http://other-source:9000');
  });

  it('LLM provider is overridden', async () => {
    const { server } = (
      await resolveCompose({ LLM_BASE_URL: 'https://llm.example.com/v1', LLM_API_KEY: 'sk-test', LLM_MODEL: 'big-model' })
    ).services;

    expect(server.environment).toMatchObject({
      LLM_BASE_URL: 'https://llm.example.com/v1',
      LLM_API_KEY: 'sk-test',
      LLM_MODEL: 'big-model',
    });
  });

  it('The capacity profile adds the capacity source', async () => {
    const withProfile = await resolveCompose({}, ['capacity']);

    expect(Object.keys(withProfile.services)).toContain('capacity-source');
  });

  it('The capacity source is built from its Dockerfile and published on port 4003', async () => {
    const withProfile = await resolveCompose({}, ['capacity']);

    expect(withProfile.services['capacity-source']).toMatchObject({
      build: { dockerfile: 'docker/capacity-source.Dockerfile' },
      ports: [{ target: 4003, published: '4003' }],
    });
  });

  it('A capacity run passes the clock to the server and the source', async () => {
    const clock = { CLOCK_START: '2026-12-01T23:58:00.000Z', CLOCK_SPEED: '1' };

    const { server, 'capacity-source': source } = (await resolveCompose(clock, ['capacity'])).services;

    expect(server.environment).toMatchObject(clock);
    expect(source.environment).toMatchObject(clock);
  });

  it('Without the clock variables no clock setting reaches the server or the source', async () => {
    const { server, 'capacity-source': source } = (await resolveCompose({}, ['capacity'])).services;

    // A pass-through variable with no value in the shell is left unset in the container (null in the resolved config).
    expect(server.environment).toMatchObject({ CLOCK_START: null, CLOCK_SPEED: null });
    expect(source.environment).toMatchObject({ CLOCK_START: null, CLOCK_SPEED: null });
  });
});
