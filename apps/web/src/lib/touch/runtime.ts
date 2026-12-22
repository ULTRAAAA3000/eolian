import { env } from 'cloudflare:workers';
import type { Counter } from './actions';
import { touchModels, type TouchEnv } from './providers';

/** The models and the daily counter as this deployment has them (bindings and secrets). */
export async function askModelsOfHost() {
  const e = env as unknown as TouchEnv & { SESSION?: Counter };
  return { models: touchModels(e), counter: e.SESSION };
}
