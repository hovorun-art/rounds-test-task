export const ERROR_CODES = ['NOT_FOUND', 'VALIDATION_FAILED', 'CONFLICT', 'INTERNAL'] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];
