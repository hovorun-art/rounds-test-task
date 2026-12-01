import {
  type AddCompetitorRequest,
  type Competitor,
  type CompetitorList,
  CompetitorListSchema,
  CompetitorSchema,
  type ErrorBody,
  ErrorBodySchema,
  ErrorCodeSchema,
} from '@competitor-pulse/contracts';

/** The server's error code of a refused request; INTERNAL for any other failure. */
export function errorCodeOf(error: unknown): ErrorBody['code'] {
  const code = ErrorCodeSchema.safeParse(error instanceof Error ? error.cause : undefined);
  return code.success ? code.data : 'INTERNAL';
}

export async function send(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(path, init);
  if (!response.ok) {
    const body = ErrorBodySchema.safeParse(await response.json().catch(() => null));
    throw new Error(`${init?.method ?? 'GET'} ${path} failed`, { cause: body.success ? body.data.code : 'INTERNAL' });
  }
  return response;
}

export async function listCompetitors(): Promise<CompetitorList> {
  const response = await send('/api/competitors');
  return CompetitorListSchema.parse(await response.json());
}

export async function addCompetitor(request: AddCompetitorRequest): Promise<Competitor> {
  const response = await send('/api/competitors', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
  });
  return CompetitorSchema.parse(await response.json());
}

export async function removeCompetitor(id: string): Promise<void> {
  await send(`/api/competitors/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
