/**
 * Seals third-party keys (a Vane key, a Gladnod script id, ...) before they reach the database.
 * AES-256-GCM, key derived from the EXTENSIONS_SECRET Worker secret with HKDF. The account id and
 * extension id are bound in as authenticated data, so a sealed value copied to another row or
 * account does not open. Format: `v1.<iv>.<ciphertext>`, base64url.
 */
export interface Vault {
  seal(accountId: string, extensionId: string, plain: string): Promise<string>;
  /** Null when the value is damaged, belongs elsewhere, or the secret was rotated. */
  open(accountId: string, extensionId: string, sealed: string): Promise<string | null>;
}

const enc = new TextEncoder();

const b64u = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const unb64u = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** Null when the secret is missing or too short: the feature is then switched off, not weak. */
export async function createVault(secret: string | undefined): Promise<Vault | null> {
  if (!secret || secret.length < 24) return null;
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'HKDF', false, [
    'deriveKey',
  ]);
  const key = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: enc.encode('eolian-extensions-v1'),
      info: enc.encode('aes'),
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  const aad = (a: string, e: string) => enc.encode(`${a}:${e}`);
  return {
    async seal(accountId, extensionId, plain) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: aad(accountId, extensionId) },
        key,
        enc.encode(plain),
      );
      return `v1.${b64u(iv)}.${b64u(new Uint8Array(ct))}`;
    },
    async open(accountId, extensionId, sealed) {
      const [v, iv, ct] = sealed.split('.');
      if (v !== 'v1' || !iv || !ct) return null;
      try {
        const pt = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: unb64u(iv), additionalData: aad(accountId, extensionId) },
          key,
          unb64u(ct),
        );
        return new TextDecoder().decode(pt);
      } catch {
        return null;
      }
    },
  };
}
