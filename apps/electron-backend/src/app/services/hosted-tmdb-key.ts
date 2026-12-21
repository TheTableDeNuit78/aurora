import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import {
    HOSTED_SERVER_TMDB_KEY,
    isTmdbApiKey,
    type HostedServerParentMessage,
} from '@iptvnator/shared/interfaces';

interface TmdbKeyWorker {
    postMessage(message: HostedServerParentMessage): void;
}

/**
 * 3R-TEL-ACTEUR-TMDB-F5 (Hugo, 8 Dec 2026 at 02:50 and 02:59: « au
 * téléphone, la fiche acteur passe par le TMDB du PC, la clé reste au PC »).
 * The PC page's TMDB key, for its server to lend its phone: in this
 * process's memory only — never in `store`, never on the disk, never in a
 * log. The server takes it once ready, then at each change; with no key,
 * nothing is sent (the server starts without one). This process asks TMDB
 * with it too (`tmdb-original-language.ts`).
 */
export function createHostedTmdbKey() {
    let key: string | null = null;
    let worker: TmdbKeyWorker | undefined;
    return {
        /** From the PC page: its key, or null (none, or TMDB off). */
        set(value: unknown): void {
            const next = isTmdbApiKey(value) ? value : null;
            if (next === key) return;
            key = next;
            worker?.postMessage({ tmdbKey: key });
        },
        /**
         * For this process's own questions to TMDB (the French-sound
         * listening): null without a key or with TMDB off.
         */
        get: (): string | null => key,
        /** The server is ready: it takes the key at once. */
        attach(process: TmdbKeyWorker): void {
            worker = process;
            if (key !== null) process.postMessage({ tmdbKey: key });
        },
        /** The server exited: the next one takes the key when ready. */
        detach(process: TmdbKeyWorker): void {
            if (worker === process) worker = undefined;
        },
    };
}

export const hostedTmdbKey = createHostedTmdbKey();

/** Only the PC's main page gives its key (`checkSender`). */
export function registerHostedTmdbKey(
    checkSender: (event: IpcMainInvokeEvent) => void
): void {
    ipcMain.handle(HOSTED_SERVER_TMDB_KEY, (event, value: unknown) => {
        checkSender(event);
        hostedTmdbKey.set(value);
    });
}
