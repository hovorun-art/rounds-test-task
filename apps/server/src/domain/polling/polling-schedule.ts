export interface AddPollingScheduleRequest {
  competitorId: string;
}
export type AddPollingScheduleResponse = void;

export interface RemovePollingScheduleRequest {
  competitorId: string;
}
export type RemovePollingScheduleResponse = void;

/** The competitors this server polls; the server that adds or removes a competitor tells it at once. */
export interface PollingSchedule {
  /** Ignored when the competitor belongs to another instance's share. */
  add(req: AddPollingScheduleRequest): AddPollingScheduleResponse;
  remove(req: RemovePollingScheduleRequest): RemovePollingScheduleResponse;
}

export const POLLING_SCHEDULE = Symbol('PollingSchedule');
