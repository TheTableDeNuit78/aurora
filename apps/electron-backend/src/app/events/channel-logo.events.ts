import { CHANNEL_LOGO_BYTES } from '@iptvnator/shared/interfaces';
import { ipcMain, session } from 'electron';
import { pictureAddress } from '../services/moved-pictures';
import { isPicture } from '../util/is-picture';

const ANSWER_MS = 10_000;
export const CHANNEL_LOGO_MAX_BYTES = 4 * 1024 * 1024;

/**
 * The bytes of a channel's logo the page already shows
 * (DEFAUT-LOGOS-SOMBRES-CASE-NOIRE, C678 B): the page draws the light line
 * around it once, and may not read a picture of another site itself. Taken
 * from the session's cache first. Nothing but a picture goes back: the page
 * must not read any other address through here.
 */
async function logoBytes(address: unknown): Promise<Uint8Array | null> {
    if (typeof address !== 'string' || !/^https?:\/\//i.test(address)) {
        return null;
    }
    try {
        // Idea 55: the page's own request went there by itself, not this one.
        const response = await session.defaultSession.fetch(
            pictureAddress(address),
            {
                cache: 'force-cache',
                credentials: 'omit',
                headers: { Accept: 'image/*' },
                signal: AbortSignal.timeout(ANSWER_MS),
            }
        );
        const size = Number(response.headers.get('content-length') ?? 0);
        if (!response.ok || size > CHANNEL_LOGO_MAX_BYTES) {
            void response.body?.cancel().catch(() => undefined);
            return null;
        }
        const bytes = Buffer.from(await response.arrayBuffer());
        return bytes.length <= CHANNEL_LOGO_MAX_BYTES && isPicture(bytes)
            ? bytes
            : null;
    } catch {
        // A silent site: the logo stays without its line.
        return null;
    }
}

export function registerChannelLogoHandlers(): void {
    ipcMain.handle(CHANNEL_LOGO_BYTES, (_event, address: unknown) =>
        logoBytes(address)
    );
}
