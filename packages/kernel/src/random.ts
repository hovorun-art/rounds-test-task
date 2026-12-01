export type NextRandomResponse = number;
export type UuidRandomResponse = string;

export interface Random {
  /** A number in [0, 1). */
  next(): NextRandomResponse;
  uuid(): UuidRandomResponse;
}

export const RANDOM = Symbol('Random');
