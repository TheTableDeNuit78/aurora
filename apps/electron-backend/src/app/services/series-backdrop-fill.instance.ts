import type {
    SeriesBackdropFillAccount,
    SeriesBackdropFillResult,
} from '../database/operations/xtream-series-backdrop-fill';
import { requestWithValidatedRedirects } from '../util/validated-axios';
import { databaseWorkerClient } from './database-worker-client';
import { whenGameOver } from './game/game-mode';
import { SeriesBackdropFill } from './series-backdrop-fill.service';

/** The app's fill of the series' list backdrops (C158 a): its timer, worker and network. */
/** A list of 31.4 MB took 3.4 s at Hugo's provider (27 Nov 2026): room for a slow evening. */
const LIST_TIMEOUT_MS = 120_000;

/**
 * A minute after the start, out of the way of the first screens. The
 * Electron e2e runs and the speed benches (`tools/aurora-speed/pass.sh`, a
 * fresh copy of the profile at each pass) set IPTVNATOR_E2E_DATA_DIR: there
 * it stays off — a list of 31 MB asked in the middle of a measure would load
 * the worker it measures — unless one sets its delay (its own e2e does).
 */
export function fillStartDelayMs(
    env: NodeJS.ProcessEnv = process.env
): number | null {
    const raw = env['AURORA_SERIES_BACKDROP_FILL_START_MS']?.trim();
    if (raw) {
        const delay = Number(raw);
        if (Number.isFinite(delay) && delay >= 0) return delay;
    }
    return env['IPTVNATOR_E2E_DATA_DIR']?.trim() ? null : 60_000;
}

/** The bytes as they came: decoding and reading them is the worker's work. */
async function readList(url: string, userAgent: string): Promise<Uint8Array> {
    const response = await requestWithValidatedRedirects<ArrayBuffer>(
        url,
        {
            method: 'GET',
            headers: { 'User-Agent': userAgent, Accept: 'application/json' },
            responseType: 'arraybuffer',
            timeout: LIST_TIMEOUT_MS,
            validateStatus: (status) => status < 500,
        },
        { allowPrivateNetworks: true }
    );
    if (response.status >= 400) throw new Error(`HTTP ${response.status}`);
    const data = response.data as ArrayBuffer | Uint8Array;
    return data instanceof Uint8Array ? data : new Uint8Array(data);
}

let filling: SeriesBackdropFill | null = null;
let startTimer: ReturnType<typeof setTimeout> | null = null;

export function startSeriesBackdropFill(): void {
    const delay = fillStartDelayMs();
    if (filling || delay === null) return;
    const current = new SeriesBackdropFill({
        accounts: () =>
            databaseWorkerClient.request<SeriesBackdropFillAccount[]>(
                'DB_SERIES_BACKDROP_FILL_ACCOUNTS',
                {}
            ),
        readList,
        fill: (playlistId, list) =>
            databaseWorkerClient.request<SeriesBackdropFillResult>(
                'DB_FILL_SERIES_BACKDROPS',
                { playlistId, list }
            ),
        log: (message, error) => console.warn(message, error),
    });
    filling = current;
    startTimer = setTimeout(() => {
        startTimer = null;
        void whenGameOver()
            .then(() => current.run())
            .catch((error) =>
                console.error('[Series backdrops] Fill failed:', error)
            );
    }, delay);
    startTimer.unref?.();
}

export function stopSeriesBackdropFill(): void {
    filling?.stop();
    filling = null;
    if (startTimer) clearTimeout(startTimer);
    startTimer = null;
}
