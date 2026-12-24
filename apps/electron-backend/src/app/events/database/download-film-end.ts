import type { Readable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { setTimeout as wait } from 'node:timers/promises';
import type { FilmEnd } from '../../services/local-film/local-film.server';
import { requestWithValidatedRedirects } from '../../util/validated-axios';
import {
    getPartialDownloadSize,
    type ReservedPartialDownloadFile,
} from './download-file-path';
import { watchDownloadInactivity } from './download-idle-timeout';
import { abandonAnswer } from './download-not-a-film';
import { isStopped } from './download-place';
import { getTransferHeaders } from './download-resume-validation';
import type { DownloadTask } from './download-task';
import {
    FilmEndAskedError,
    toRefusedTransfer,
} from './download-transfer-errors';

/** The player reads by blocks of 32 KB: it asks a little before the index. */
const AHEAD_BYTES = 64 * 1024;
/** It stays in memory while the film comes; an index weighs a few MB. */
const MAX_END_BYTES = 32 * 1024 * 1024;
/** Past it, « Lecture » takes the provider's own address, as before. */
const ASKED_FOR_MS = 15_000;
const LOOK_EVERY_MS = 100;
/** A server that says nothing for so long keeps the download waiting. */
const SILENCE_MS = 10_000;

/**
 * Idea 131: most films in `.mkv`, and some in `.mp4`, end with the index the
 * player jumps by, which it may want before the first picture: read as it
 * comes, such a film would wait for its whole download. The account has one
 * place, so the download closes its own connection, asks for the last bytes,
 * then goes on where it was. `null` when they cannot be had: the provider's
 * own address then serves the film, as before.
 */
export async function askFilmEnd(
    task: DownloadTask,
    indexAt: number,
    /** The same download still runs, on the same film. */
    running: () => boolean
): Promise<FilmEnd | null> {
    const from = Math.max(0, indexAt - AHEAD_BYTES);
    const total = task.totalBytes ?? 0;
    const hopeless = () =>
        !!task.waitsForPlace ||
        task.rangeResumable === false ||
        isStopped(task) ||
        !running();
    if (!keptEnd(task, indexAt)) {
        if (indexAt >= total || total - from > MAX_END_BYTES || hopeless()) {
            return null;
        }
        task.endAsked ??= from;
    }
    for (
        let waited = 0;
        task.endAsked !== undefined && waited < ASKED_FOR_MS && !hopeless();
        waited += LOOK_EVERY_MS
    ) {
        // At each look: it may have been opening its connection until now.
        task.reopen?.();
        await wait(LOOK_EVERY_MS);
    }
    return keptEnd(task, indexAt);
}

/** While this answer comes, the player may have it closed for the end. */
export function letFilmEndBeAsked(
    task: DownloadTask,
    readable: Readable
): () => void {
    task.reopen = () => {
        if (task.rangeResumable) readable.destroy(new FilmEndAskedError());
    };
    return () => {
        task.reopen = undefined;
    };
}

/**
 * Between two connections of the download: the end the player waits for. What
 * it throws is what the download itself would meet — the account is then asked
 * again before anything else is opened.
 */
export async function bringFilmEnd(
    task: DownloadTask,
    reservation: ReservedPartialDownloadFile
): Promise<void> {
    const from = task.endAsked;
    const total = task.totalBytes;
    // Never its first request: refused there, the whole download would fail.
    if (from === undefined || !task.rangeResumable) return;
    const restarts = task.transferRestarts ?? 0;
    try {
        const bytes = total ? await readFilmEnd(task, from, total) : null;
        if (bytes) task.filmEnd = { bytes, from, restarts };
    } catch (error) {
        throw (
            toRefusedTransfer(
                error,
                getPartialDownloadSize(reservation.path),
                total
            ) ?? error
        );
    } finally {
        task.endAsked = undefined;
    }
}

/** The end already here, unless the film was begun again since. */
function keptEnd(task: DownloadTask, indexAt: number): FilmEnd | null {
    const kept = task.filmEnd;
    return kept &&
        kept.from <= indexAt &&
        kept.restarts === (task.transferRestarts ?? 0)
        ? kept
        : null;
}

async function readFilmEnd(
    task: DownloadTask,
    from: number,
    total: number
): Promise<Buffer | null> {
    // What a pause or a cancel aborts.
    const abort = new AbortController();
    task.abortController = abort;
    if (isStopped(task)) return null;
    const { data, headers, status } =
        await requestWithValidatedRedirects<Readable>(
            task.url,
            {
                headers: getTransferHeaders(task, from),
                method: 'GET',
                responseType: 'stream',
                signal: abort.signal,
                timeout: SILENCE_MS,
                transitional: { clarifyTimeoutError: true },
                validateStatus: (answered) => answered >= 200 && answered < 300,
            },
            { allowPrivateNetworks: true }
        );
    const range = String(headers['content-range'] ?? '').toLowerCase();
    // Another film than the one coming, or a server that ignores `Range`.
    if (status !== 206 || range !== `bytes ${from}-${total - 1}/${total}`) {
        abandonAnswer(data);
        return null;
    }
    const chunks: Buffer[] = [];
    const stop = () => data.destroy(new Error('Download aborted'));
    abort.signal.addEventListener('abort', stop, { once: true });
    if (abort.signal.aborted) stop();
    data.on('data', (chunk: Buffer) => chunks.push(chunk));
    const stopWatching = watchDownloadInactivity(data, SILENCE_MS);
    try {
        await finished(data, { writable: false });
    } finally {
        stopWatching();
        abort.signal.removeEventListener('abort', stop);
    }
    const bytes = Buffer.concat(chunks);
    return bytes.length === total - from ? bytes : null;
}
