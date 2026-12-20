import { getCms } from '../cms/runtime';
import { getDoctorDeps } from '../doctor/runtime';
import type { OAuthDeps } from './http';

export async function getOAuthDeps(): Promise<OAuthDeps | null> {
  const cms = await getCms();
  return cms ? { core: cms.core, origin: cms.origin, store: getDoctorDeps().store } : null;
}
