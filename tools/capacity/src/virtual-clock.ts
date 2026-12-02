/** Real time, or from `start` onwards at `speed` times real time: the same settings the server's clock takes. */
export class VirtualClock {
  private readonly anchor = Date.now();

  constructor(private readonly p: { start?: Date; speed: number }) {}

  now(): Date {
    if (!this.p.start) {
      return new Date();
    }
    return new Date(this.p.start.getTime() + (Date.now() - this.anchor) * this.p.speed);
  }
}
