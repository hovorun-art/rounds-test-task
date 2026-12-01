import { errorCodeOf } from './features/competitors/competitors-api';

const MAX_RETRIES = 3;

/** A competitor that is not tracked will not appear by asking again; other failures are tried a few times. */
export function shouldRetryQuery(failures: number, error: unknown): boolean {
  return errorCodeOf(error) !== 'NOT_FOUND' && failures < MAX_RETRIES;
}
