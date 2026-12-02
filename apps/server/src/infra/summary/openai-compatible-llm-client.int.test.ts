import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OpenAiCompatibleLlmClient } from './openai-compatible-llm-client.js';

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

const answerOf = (content: string | null, finishReason = 'stop') =>
  JSON.stringify({ choices: [{ message: { role: 'assistant', content }, finish_reason: finishReason }] });

describe('OpenAiCompatibleLlmClient', () => {
  let server: Server;
  let handle: Handler;
  let client: OpenAiCompatibleLlmClient;
  let quickClient: OpenAiCompatibleLlmClient;

  beforeAll(async () => {
    server = createServer((req, res) => handle(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
    client = new OpenAiCompatibleLlmClient({ baseUrl, apiKey: 'secret-key', model: 'mock-model', timeoutSeconds: 2 });
    quickClient = new OpenAiCompatibleLlmClient({ baseUrl, apiKey: 'secret-key', model: 'mock-model', timeoutSeconds: 0.2 });
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it('posts the messages to the configured endpoint with the key and the model', async () => {
    let received = { method: '', url: '', authorization: '', body: '' };
    handle = (req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        received = {
          method: req.method ?? '',
          url: req.url ?? '',
          authorization: req.headers.authorization ?? '',
          body: Buffer.concat(chunks).toString(),
        };
        res.writeHead(200, { 'content-type': 'application/json' }).end(answerOf('Price went up'));
      });
    };

    const answer = await client.complete({ system: 'Be brief', user: 'price changed' });

    expect(answer).toEqual({ kind: 'ANSWER', text: 'Price went up', cutOff: false });
    expect(received.method).toBe('POST');
    expect(received.url).toBe('/v1/chat/completions');
    expect(received.authorization).toBe('Bearer secret-key');
    expect(JSON.parse(received.body)).toEqual({
      model: 'mock-model',
      messages: [
        { role: 'system', content: 'Be brief' },
        { role: 'user', content: 'price changed' },
      ],
    });
  });

  it('marks an answer the model stopped at its length limit as cut off', async () => {
    handle = (_req, res) => res.writeHead(200).end(answerOf('Price wen', 'length'));

    expect(await client.complete({ system: 's', user: 'u' })).toEqual({
      kind: 'ANSWER',
      text: 'Price wen',
      cutOff: true,
    });
  });

  it('answers rate limited with the Retry-After seconds for a 429', async () => {
    handle = (_req, res) => res.writeHead(429, { 'retry-after': '30' }).end('{}');

    expect(await client.complete({ system: 's', user: 'u' })).toEqual({ kind: 'RATE_LIMITED', retryAfterSeconds: 30 });
  });

  it('answers rate limited with no seconds for a 429 without Retry-After', async () => {
    handle = (_req, res) => res.writeHead(429).end('{}');

    expect(await client.complete({ system: 's', user: 'u' })).toEqual({ kind: 'RATE_LIMITED', retryAfterSeconds: null });
  });

  it.each([500, 401, 404])('answers failed for a %i', async (status) => {
    handle = (_req, res) => res.writeHead(status).end('{}');

    expect(await client.complete({ system: 's', user: 'u' })).toEqual({ kind: 'FAILED' });
  });

  it.each([
    ['not JSON', 'oops'],
    ['JSON with no choices', '{"choices":[]}'],
  ])('answers failed for a 200 with a body that is %s', async (_name, body) => {
    handle = (_req, res) => res.writeHead(200).end(body);

    expect(await client.complete({ system: 's', user: 'u' })).toEqual({ kind: 'FAILED' });
  });

  it('answers failed when the answer takes longer than the timeout', async () => {
    handle = () => {
      // never answers
    };

    expect(await quickClient.complete({ system: 's', user: 'u' })).toEqual({ kind: 'FAILED' });
  });
});
