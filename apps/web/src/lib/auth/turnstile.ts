/** Cloudflare Turnstile server-side check. Fails closed: any doubt means "not human". */
export async function verifyTurnstile(input: {
  secret: string;
  token: string | null | undefined;
  ip?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<boolean> {
  if (!input.token || input.token.length > 2048) return false;
  try {
    const body = new URLSearchParams({ secret: input.secret, response: input.token });
    if (input.ip) body.set('remoteip', input.ip);
    const res = await (input.fetchImpl ?? fetch)(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      { method: 'POST', body },
    );
    if (!res.ok) return false;
    const json = (await res.json()) as { success?: boolean };
    return json.success === true;
  } catch {
    return false;
  }
}
