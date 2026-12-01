import type {
  FetchListingSourceRequest,
  FetchListingSourceResponse,
  ListingSource,
} from '../../domain/listing/listing-source.js';

export interface HttpListingSourceParams {
  baseUrl: string;
  requestTimeoutSeconds: number;
}

const DEFAULT_RETRY_AFTER_SECONDS = 1;

/** Asks the listing source over HTTP and sorts every way the request can end into an answer. */
export class HttpListingSource implements ListingSource {
  constructor(private readonly p: HttpListingSourceParams) {}

  async fetch(req: FetchListingSourceRequest): Promise<FetchListingSourceResponse> {
    const url = `${this.p.baseUrl.replace(/\/$/, '')}/listings/${encodeURIComponent(req.competitorId)}`;
    try {
      const response = await fetch(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(this.p.requestTimeoutSeconds * 1000),
      });
      if (response.status === 404) {
        return { kind: 'NOT_LISTED' };
      }
      if (response.status === 429) {
        return { kind: 'RATE_LIMITED', retryAfterSeconds: this.readRetryAfter(response) };
      }
      if (response.status !== 200) {
        return { kind: 'FAILED', failure: 'ERROR_STATUS' };
      }
      return this.readListing(await response.text());
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      return { kind: 'FAILED', failure: timedOut ? 'TIMEOUT' : 'UNREACHABLE' };
    }
  }

  private readRetryAfter(response: Response): number {
    const seconds = Number(response.headers.get('retry-after'));
    return Number.isFinite(seconds) && seconds > 0 ? seconds : DEFAULT_RETRY_AFTER_SECONDS;
  }

  private readListing(body: string): FetchListingSourceResponse {
    try {
      const raw: unknown = JSON.parse(body);
      if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
        return { kind: 'LISTED', raw: raw as Record<string, unknown> };
      }
    } catch {
      // not JSON: unreadable below
    }
    return { kind: 'FAILED', failure: 'UNREADABLE' };
  }
}
