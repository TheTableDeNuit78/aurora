/**
 * 3R-TEL-CODE6 (Hugo, 1 Dec 2026 at 14:58-15:00): the PC's server asks its
 * phone for 6 fixed digits, typed by hand on another device.
 */
const SIX_DIGITS = /^\d{6}$/;

/** « 123 456 »: the code as the PC shows it, easy to read and type. */
export function formatPhoneCode(code: string): string {
    return SIX_DIGITS.test(code)
        ? `${code.slice(0, 3)} ${code.slice(3)}`
        : code;
}

/**
 * « 123 456 » or « 123456 » typed: the 6 digits — also « 123-456 »,
 * « 123.456 », or with a stray « / » typed at the end of the address
 * (3R-TEL-ADRESSE-CODE). Any other token (a long one of another server,
 * letters and all) stays as typed.
 */
export function normalizeAccessCode(token: string): string {
    const digits = token.replace(/[\s.\-/]+/g, '');
    return SIX_DIGITS.test(digits) ? digits : token;
}
