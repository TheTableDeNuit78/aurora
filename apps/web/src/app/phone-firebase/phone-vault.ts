/**
 * The connection to Hugo's Firebase backup, in Android's vault (the mobile
 * app, 4.3; `Vault.java`): his password is typed once, and never kept. What is
 * kept opens the backup, not his Firebase account's password, and stops
 * working the day he changes it on a PC.
 */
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
        const kept = JSON.parse(String(text)) as PhoneFirebaseConnection | null;
        const texts = [
            kept?.key,
            kept?.session.uid,
            kept?.session.email,
            kept?.session.idToken,
            kept?.session.refreshToken,
        ];
        return texts.every((it) => typeof it === 'string') &&
            typeof kept?.session.expiresAt === 'number'
            ? kept
            : null;
    } catch {
        return null;
    }
}
