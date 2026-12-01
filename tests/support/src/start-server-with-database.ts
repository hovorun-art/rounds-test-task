import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { type StartedNetwork, type StartedTestContainer, Wait } from 'testcontainers';
import { buildImage, SERVER_IMAGE } from './build-image.js';

/**
 * Starts PostgreSQL (alias `postgres`) and the server image (alias `server`) on the network.
 * Each container is added to `started` as soon as it runs, so the caller stops it even if a later step fails.
 */
export async function startServerWithDatabase({
  network,
  started,
}: {
  network: StartedNetwork;
  started: StartedTestContainer[];
}) {
  const database = await new PostgreSqlContainer('postgres:18-alpine')
    .withUsername('test')
    .withPassword('test')
    .withDatabase('test')
    .withNetwork(network)
    .withNetworkAliases('postgres')
    .start();
  started.push(database);
  const serverImage = await buildImage(SERVER_IMAGE);
  const server = await serverImage
    .withNetwork(network)
    .withNetworkAliases('server')
    .withEnvironment({
      DATABASE_URL: 'postgresql://test:test@postgres:5432/test',
      LISTING_SOURCE_BASE_URL: 'http://listing-source:4002',
      LLM_BASE_URL: 'http://mock-llm:4001/v1',
      LLM_API_KEY: 'test-key',
      LLM_MODEL: 'test-model',
    })
    .withExposedPorts(3000)
    .withWaitStrategy(Wait.forHttp('/api/health', 3000))
    .start();
  started.push(server);
  return { database, server };
}
