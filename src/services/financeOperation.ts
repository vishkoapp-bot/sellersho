import { ApiError } from './apiClient';
import { postIdempotent } from './idempotentPost';

export function financeOutcomeUnknown(cause: unknown): boolean {
  return !(cause instanceof ApiError) || cause.status === 0 || cause.status === 408 || cause.status >= 500;
}

export function financeOperation<T>(endpoint: string, payload: object, accountOperation: string, accepts: (value: any) => boolean): Promise<T> {
  return postIdempotent(endpoint, payload, 'finance', accountOperation, result => {
    if (result === null || typeof result !== 'object' || !accepts(result)) throw new Error('Financial request outcome could not be confirmed');
    return result as T;
  });
}
