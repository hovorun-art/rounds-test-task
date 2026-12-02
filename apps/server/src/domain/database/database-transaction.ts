export interface RunDatabaseTransactionRequest<T> {
  /** Every repository call made while it runs joins the transaction. */
  work(): Promise<T>;
}
export type RunDatabaseTransactionResponse<T> = T;

/** Runs several repository writes all or nothing. */
export interface DatabaseTransaction {
  /** Commits when `work` resolves; when it throws, rolls everything back and rethrows. */
  run<T>(req: RunDatabaseTransactionRequest<T>): Promise<RunDatabaseTransactionResponse<T>>;
}

export const DATABASE_TRANSACTION = Symbol('DatabaseTransaction');
