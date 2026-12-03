export interface PauseRateLimiterRequest {
  /** No slot is given for this long, counted from now. */
  seconds: number;
}
export type PauseRateLimiterResponse = void;

export type AcquireRateLimiterResponse = void;
/** True when a slot was free now and has been taken. */
export type TryAcquireRateLimiterResponse = boolean;

/** How many slots are free right now. */
export type AvailableRateLimiterResponse = number;

/** Spaces the requests of one loop that waits for its turn, and holds them back while it is paused. */
export interface WaitingRateLimiter {
  /** Waits for the pause and the spacing, then takes the next slot. */
  acquire(): Promise<AcquireRateLimiterResponse>;
  /** The longer of this pause and the one already running holds. */
  pause(req: PauseRateLimiterRequest): PauseRateLimiterResponse;
}

/** Gives the free slots of a window to a loop that never waits for one. */
export interface SlotRateLimiter {
  /** The slots `tryAcquire` would give now, one after the other. */
  available(): AvailableRateLimiterResponse;
  /** Takes the next slot only if it is free now. */
  tryAcquire(): TryAcquireRateLimiterResponse;
  /** The longer of this pause and the one already running holds. */
  pause(req: PauseRateLimiterRequest): PauseRateLimiterResponse;
}
