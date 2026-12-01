import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { type StartedNetwork, Wait } from 'testcontainers';
import { buildImage, SERVER_IMAGE } from './build-image.js';

/** Starts PostgreSQL (alias `postgres`) and the server image (alias `server`) on the network. */
export async function startServerWithDatabase({ network }: { network: StartedNetwork }) {
  const database = await new PostgreSqlContainer('postgres:18-alpine')
    .withUsername('test')
    .withPassword('test')
    .withDatabase('test')
    .withNetwork(network)
    .withNetworkAliases('postgres')
    .start();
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
  return { database, server };
}
