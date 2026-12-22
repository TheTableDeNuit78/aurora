import { randomInt } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The code the PC's server asks of its phone: 6 digits. */
export const HOSTED_ACCESS_CODE_PATTERN = /^\d{6}$/;
/** The code from before 3R-TEL-CODE6: 20 hexadecimal signs. */
const OLD_ACCESS_CODE_PATTERN = /^[a-f0-9]{20}$/;

const drawCode = () => randomInt(0, 1_000_000);

/**
 * 3R-TEL-CODE6 (Hugo, 1 Dec 2026 at 14:58-15:00: « le jeton est trop grand
 * et trop compliqué » ; « un code à 6 chiffres, c'est bon » ; « un code
 * fixe ») — the server's code, drawn once and kept in `<dir>/access-code`:
 * the same at every start, typed by hand on another device. A file from
 * before (20 hexadecimal signs) gives way to a 6-digit code; anything else
 * stops the start, as before.
 */
export function readHostedAccessCode(dir: string, draw = drawCode): string {
    const newAccessCode = () => String(draw()).padStart(6, '0');
    const filename = join(dir, 'access-code');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
        writeFileSync(filename, newAccessCode(), {
            flag: 'wx',
            mode: 0o600,
            flush: true,
        });
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    let code = readFileSync(filename, 'utf8');
    if (OLD_ACCESS_CODE_PATTERN.test(code)) {
        // Written beside, then put in place: a stop halfway never leaves
        // a broken file, which would keep the server from starting.
        code = newAccessCode();
        const next = `${filename}.new`;
        writeFileSync(next, code, { mode: 0o600, flush: true });
        renameSync(next, filename);
    }
    if (!HOSTED_ACCESS_CODE_PATTERN.test(code))
        throw new Error('Invalid hosted access code');
    return code;
}
