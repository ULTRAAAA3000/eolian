import { getSlotDeps } from '../slot/runtime';
import type { QuoteDeps } from './api';

/** Quote sends through the same mail providers and budget as booking. */
export const getQuoteDeps = (): Promise<QuoteDeps | null> => getSlotDeps();
