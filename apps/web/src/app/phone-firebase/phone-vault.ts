/**
 * The connection to Hugo's Firebase backup, in Android's vault (the mobile
 * app, 4.3; `Vault.java`): his password is typed once, and never kept. What is
 * kept opens the backup, not his Firebase account's password, and stops
 * working the day he changes it on a PC.
 */
import type { FirebaseSession } from '@iptvnator/shared/firebase-backup';
import { askPhoneApp } from '../phone-ask';
import type { PhoneFirebaseConnection } from './phone-firebase';

/**
 * Whether the next start of the app will find it; `null` empties the vault.
 * Rejects when the app does not answer: older than the page, it has no vault.
 */
export async function keepInVault(
    page: Window,
    connection: PhoneFirebaseConnection | null
): Promise<boolean> {
    const text = connection === null ? null : JSON.stringify(connection);
    return (await askPhoneApp(page, 'vaultKept', 'keepVault', text)) === true;
}

/** `null`: nothing opens any more (the phone lost the vault's key). */
export async function connectionInVault(
    page: Window
): Promise<PhoneFirebaseConnection | null> {
    const text = await askPhoneApp(page, 'vault', 'askVault');
    try {
        return connectionOf(JSON.parse(String(text)));
    } catch {
        return null;
    }
}

type Loose<T> = { readonly [Name in keyof T]?: unknown };

/** A connection as JSON gives it back; `null`: a part is missing or wrong. */
export function connectionOf(value: unknown): PhoneFirebaseConnection | null {
    const { key, session } = (value ?? {}) as Loose<PhoneFirebaseConnection>;
    const held = (session ?? {}) as Loose<FirebaseSession>;
    const { uid, email, idToken, refreshToken, expiresAt } = held;
    const texts = [key, uid, email, idToken, refreshToken];
    if (!texts.every((it) => typeof it === 'string')) return null;
    if (typeof expiresAt !== 'number') return null;
    return {
        key,
        session: { uid, email, idToken, refreshToken, expiresAt },
    } as PhoneFirebaseConnection;
}
