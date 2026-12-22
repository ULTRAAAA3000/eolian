/**
 * Bank details and the text of a payment QR. Eolian never touches the money: the client's bank
 * app reads the code and pays the business directly.
 */
import { CoreError } from '../errors';
import { plainLabel } from '../booking/config';

export interface PayTo {
  /** The account holder, as the bank knows them. */
  payee: string;
  iban: string;
  /** Optional, for EUR transfers. */
  bic: string;
}

export function isIban(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  let rest = 0;
  for (const ch of iban.slice(4) + iban.slice(0, 4)) {
    const v = parseInt(ch, 36);
    rest = (v > 9 ? rest * 100 + v : rest * 10 + v) % 97;
  }
  return rest === 1;
}

/** Null when all fields are empty: then no QR is shown. */
export function validatePayTo(input: {
  payee?: unknown;
  iban?: unknown;
  bic?: unknown;
}): PayTo | null {
  const iban = String(input.iban ?? '')
    .replace(/\s/g, '')
    .toUpperCase();
  const bic = String(input.bic ?? '')
    .replace(/\s/g, '')
    .toUpperCase();
  const payee = plainLabel(input.payee, 'Account holder', 70, true);
  if (!iban && !payee && !bic) return null;
  if (!isIban(iban)) throw new CoreError('invalid', 'That IBAN is not valid. Check the digits.');
  if (!payee) throw new CoreError('invalid', 'Write the name of the account holder.');
  if (bic && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bic))
    throw new CoreError('invalid', 'That BIC is not valid.');
  return { payee, iban, bic };
}

const plain = (s: string, max: number) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9 .,/+-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/**
 * QR Platba (SPAYD) for koruna, the EPC code for euro; null for other currencies, where the
 * account is shown as text only. `amount` is in hundredths, `ref` a number.
 */
export function paymentCode(
  to: PayTo,
  amount: number,
  currency: string,
  ref: number,
): string | null {
  if (amount <= 0) return null;
  const value = (amount / 100).toFixed(2);
  // The Czech code has room for ten characters of amount; above that the client types it.
  if (currency === 'CZK' && value.length <= 10)
    return `SPD*1.0*ACC:${to.iban}*AM:${value}*CC:CZK*X-VS:${ref}*MSG:${plain(`Quote ${ref}`, 60)}`;
  if (currency === 'EUR' && amount <= 99_999_999_999)
    return [
      'BCD',
      '002',
      '1',
      'SCT',
      to.bic,
      to.payee.slice(0, 70),
      to.iban,
      `EUR${value}`,
      '',
      '',
      `Quote ${ref}`,
    ].join('\n');
  return null;
}
