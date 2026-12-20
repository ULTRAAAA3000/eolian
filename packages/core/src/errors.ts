import type { Finding } from './checks';

export type CoreErrorCode = 'not_found' | 'invalid' | 'conflict' | 'blocked' | 'limit';

export class CoreError extends Error {
  constructor(
    readonly code: CoreErrorCode,
    message: string,
    readonly findings?: Finding[],
  ) {
    super(message);
    this.name = 'CoreError';
  }
}
