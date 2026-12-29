import { HEARD_FRENCH_CHANGED_EVENT } from '@iptvnator/shared/interfaces';
import App from '../app';
import type { FrenchAudioAccount } from '../database/operations/french-audio-candidates.operations';
import { requestWithValidatedRedirects } from '../util/validated-axios';
import {
    onAccountsRemoved,
    onCatalogImported,
} from './catalog-imported-signal';
import { databaseWorkerClient } from './database-worker-client';
import { askAWorkerOfItsOwn } from './database-worker-of-its-own';
import {
    getFrenchContentOnlySetting,
    onFrenchContentOnlySettingChange,
} from './french-content-only-setting';
import { FrenchAudioListening } from './french-audio-listening.service';
import { whenGameOver } from './game/game-mode';
import { tmdbOriginalLanguage } from './tmdb-original-language';

/** The app's French-sound listening (C142 a): its timers, worker, network and window. */
const EVERY_MS = 60 * 60 * 1000;
const SHEET_TIMEOUT_MS = 15_000;
/** After the last of an account's imports (films, then series), not between them. */
export const AFTER_IMPORT_MS = 10_000;

/**
 * A minute after the start, out of the way of the first screens. The
 * Electron e2e runs leave it off, unless one sets its delay: a pass in the
 * middle of another test would change the lists it reads.
 */
export function firstPassDelayMs(
    env: NodeJS.ProcessEnv = process.env
): number | null {
    const raw = env['AURORA_FRENCH_AUDIO_START_MS']?.trim();
    if (raw) {
        const delay = Number(raw);
        if (Number.isFinite(delay) && delay >= 0) return delay;
    }
    return env['IPTVNATOR_E2E_DATA_DIR']?.trim() ? null : 60_000;
}

export async function readSheet(
    url: string,
    userAgent: string,
    signal?: AbortSignal
): Promise<unknown> {
    const response = await requestWithValidatedRedirects<unknown>(
        url,
        {
            method: 'GET',
            headers: { 'User-Agent': userAgent, Accept: 'application/json' },
            timeout: SHEET_TIMEOUT_MS,
            signal,
            validateStatus: (status) => status < 500,
        },
        { allowPrivateNetworks: true }
    );
    if (response.status >= 400) throw new Error(`HTTP ${response.status}`);
    return response.data;
}

let listening: FrenchAudioListening | null = null;
let firstTimer: ReturnType<typeof setTimeout> | null = null;
let everyTimer: ReturnType<typeof setInterval> | null = null;
let importTimer: ReturnType<typeof setTimeout> | null = null;
let unsubscribe: (() => void) | null = null;
let unsubscribeImports: (() => void) | null = null;
let unsubscribeRemovals: (() => void) | null = null;

export function startFrenchAudioListening(): void {
    const delay = firstPassDelayMs();
    if (listening || delay === null) return;
    const current = new FrenchAudioListening({
        // The choice reads every title of the catalog and every verdict in one
        // go, a minute after the start, then every hour: in the app's worker,
        // a click that needs the base waited for its end.
        candidates: async () => {
            const accounts = await askAWorkerOfItsOwn<FrenchAudioAccount[]>(
                'DB_FRENCH_AUDIO_CANDIDATES',
                {}
            );
            // The French copies it wrote: the app's worker leaves out other
            // titles, before the screens are told.
            if (accounts.some((account) => account.copiesChanged))
                await databaseWorkerClient.request<boolean>(
                    'DB_RELOAD_HEARD_FRENCH',
                    {}
                );
            return accounts;
        },
        writeHeard: (playlistId, entries) =>
            databaseWorkerClient.request<boolean>('DB_WRITE_HEARD_FRENCH', {
                playlistId,
                entries,
            }),
        readSheet: (url, userAgent) => readSheet(url, userAgent),
        originalLanguage: (type, tmdbId) => tmdbOriginalLanguage(type, tmdbId),
        accountExists: async (playlistId) =>
            (await databaseWorkerClient.request<unknown>('DB_GET_PLAYLIST', {
                playlistId,
            })) != null,
        frenchOnly: getFrenchContentOnlySetting,
        notifyChanged: () => {
            const window = App.mainWindow;
            if (window && !window.isDestroyed())
                window.webContents.send(HEARD_FRENCH_CHANGED_EVENT);
        },
        now: () => Date.now(),
        sleep: async (ms) => {
            await new Promise((resolve) => setTimeout(resolve, ms));
            // Idea 148: between two titles, the end of his game.
            await whenGameOver();
        },
    });
    listening = current;
    const run = () =>
        void whenGameOver()
            .then(() => current.run())
            .catch((error) =>
                console.error('[French audio] Listening pass failed:', error)
            );
    firstTimer = setTimeout(() => {
        firstTimer = null;
        run();
        everyTimer = setInterval(run, EVERY_MS);
        everyTimer.unref?.();
    }, delay);
    firstTimer.unref?.();
    // Ticked again: listened to at once, not an hour later.
    unsubscribe = onFrenchContentOnlySettingChange((active) => {
        if (active) run();
    });
    // A new or refreshed account: its titles are listened to once imported.
    unsubscribeImports = onCatalogImported(() => {
        if (importTimer) clearTimeout(importTimer);
        importTimer = setTimeout(() => {
            importTimer = null;
            run();
        }, AFTER_IMPORT_MS);
        importTimer.unref?.();
    });
    // 3R-ECOUTE-COMPTE-SUPPRIME: a deleted account is not read on.
    unsubscribeRemovals = onAccountsRemoved(() => current.accountsRemoved());
}

export function stopFrenchAudioListening(): void {
    listening?.stop();
    listening = null;
    if (firstTimer) clearTimeout(firstTimer);
    if (everyTimer) clearInterval(everyTimer);
    if (importTimer) clearTimeout(importTimer);
    firstTimer = everyTimer = importTimer = null;
    unsubscribe?.();
    unsubscribeImports?.();
    unsubscribeRemovals?.();
    unsubscribe = unsubscribeImports = unsubscribeRemovals = null;
}
