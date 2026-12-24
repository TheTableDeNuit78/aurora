import type {
    ElectronDownloadFileRelocation,
    ElectronDownloadRelocationProgress,
    ElectronDownloadRelocationResult,
    ElectronDownloadUnmovedReason,
} from '@iptvnator/shared/interfaces';
import { lstat, mkdtemp, rmdir, stat } from 'node:fs/promises';
import { dirname, join, parse, relative } from 'node:path';
import { broadcastDownloadUpdate } from './download-broadcast';
import { FileTooLargeForDiskError, readDiskSpace } from './download-disk-space';
import { checkDeletable, readDeletableRows } from './download-file-deletion';
import { getPartialDownloadPath } from './download-file-path';
import { isPathClaimed } from './download-path-claimed';
import { placeFile, type RelocationWatch } from './download-relocate-copy';
import {
    type FileMove,
    type MovedFile,
    noteMove,
    settleLeftMoves,
    settleMove,
    whileOnTheWay,
} from './download-relocate-journal';
import {
    DownloadRowChangedError,
    filesAt,
    pointRowAt,
} from './download-relocate-row';
import {
    isSubtitleBesideFilm,
    type WrittenDownloadSubtitle,
} from './download-subtitles-record';

/**
 * « Déplacer vers… » (idea 145): the chosen films go to a folder picked in
 * Windows' own dialog, their subtitles with them, and their rows follow. The
 * order, for each film: the move is written down, its files are put at the
 * new place, the row says so, then the old place is emptied
 * (`download-relocate-journal.ts`). One move at a time.
 */

export interface RelocationAsk {
    /** Windows' dialog, opened at that folder; null when it was closed. */
    readonly chooseFolder: (start: string) => Promise<string | null>;
    readonly onProgress: (progress: ElectronDownloadRelocationProgress) => void;
}

interface FilmToMove {
    readonly id: number;
    readonly path: string;
    readonly size: number;
    readonly subtitles: readonly WrittenDownloadSubtitle[];
}

let running: AbortController | undefined;

/** « Arrêter »: the film under way goes back, those already moved stay. */
export function stopRelocation(): void {
    running?.abort();
}

/** `ids` comes from the page: only whole numbers are taken. */
export async function relocateFilesRequest(
    ids: unknown,
    ask: RelocationAsk
): Promise<ElectronDownloadRelocationResult> {
    if (running) return { outcome: 'busy' };
    running = new AbortController();
    try {
        const wanted = Array.isArray(ids) ? [...new Set(ids)] : [];
        return await relocate(
            wanted.filter((id): id is number => Number.isSafeInteger(id)),
            ask,
            running.signal
        );
    } catch (error) {
        console.error('[Downloads] The files could not be moved:', error);
        return { outcome: 'unavailable' };
    } finally {
        running = undefined;
    }
}

async function relocate(
    ids: readonly number[],
    ask: RelocationAsk,
    signal: AbortSignal
): Promise<ElectronDownloadRelocationResult> {
    // Looked at before the dialog, so that it never opens for nothing.
    const asked = await readFilms(ids);
    if (asked.films.length === 0)
        return { outcome: 'done', folder: '', results: asked.kept };

    const folder = await ask.chooseFolder(dirname(asked.films[0].path));
    if (!folder) return { outcome: 'canceled' };
    if (!(await takesFiles(folder))) return { outcome: 'folder-refused' };

    await settleLeftMoves();
    // And again: the dialog may have stayed open for long.
    const { films, kept } = await readFilms(ids, folder);
    const room = await missingRoom(films, folder);
    if (room) return { outcome: 'no-room', ...room };

    const results = [...kept];
    await whileOnTheWay(
        films.map(({ id }) => id),
        async () => {
            const watchOf = progressOf(films, signal, ask.onProgress);
            for (const film of films) {
                results.push(await moveFilm(film, folder, watchOf(film)));
                broadcastDownloadUpdate();
            }
        }
    );
    return { outcome: 'done', folder, results };
}

/** The films that may move, and why the others stay. */
async function readFilms(
    ids: readonly number[],
    folder?: string
): Promise<{ films: FilmToMove[]; kept: ElectronDownloadFileRelocation[] }> {
    const rows = await readDeletableRows(ids);
    const films: FilmToMove[] = [];
    const kept: ElectronDownloadFileRelocation[] = [];
    for (const id of ids) {
        const row = rows.get(id);
        const checked = await checkDeletable(row, { lstat });
        if (typeof checked === 'string') {
            kept.push({ id, moved: false, reason: checked });
        } else if (
            folder !== undefined &&
            relative(dirname(checked.path), folder) === ''
        ) {
            kept.push({ id, moved: false, reason: 'same-folder' });
        } else {
            films.push({
                id,
                ...checked,
                subtitles: await ownSubtitles(checked.path, row?.subtitles),
            });
        }
    }
    return { films, kept };
}

/** Those still ours, as « Retirer du disque » tells them. */
async function ownSubtitles(
    filmPath: string,
    written: readonly WrittenDownloadSubtitle[] = []
): Promise<WrittenDownloadSubtitle[]> {
    const own: WrittenDownloadSubtitle[] = [];
    for (const subtitle of written) {
        if (!isSubtitleBesideFilm(filmPath, subtitle.path)) continue;
        const stats = await lstat(subtitle.path).catch(() => null);
        if (stats?.isFile() && stats.size === subtitle.bytes)
            own.push(subtitle);
    }
    return own;
}

/** Asked to the folder itself: Windows' rights do not say it all. */
async function takesFiles(folder: string): Promise<boolean> {
    try {
        await rmdir(await mkdtemp(join(folder, '.aurora-')));
        return true;
    } catch {
        return false;
    }
}

const bytesOf = (film: FilmToMove): number =>
    film.subtitles.reduce((sum, { bytes }) => sum + bytes, film.size);

/**
 * What lacks for all of them, or null. Only a file of another disk takes room
 * there; a disk that cannot tell refuses nothing.
 */
async function missingRoom(
    films: readonly FilmToMove[],
    folder: string
): Promise<{ neededBytes: number; freeBytes: number } | null> {
    const { dev } = await stat(folder);
    let copiedBytes = 0;
    for (const film of films) {
        if ((await stat(dirname(film.path))).dev !== dev)
            copiedBytes += bytesOf(film);
    }
    const space = copiedBytes > 0 ? await readDiskSpace(folder) : null;
    if (!space) return null;
    const neededBytes = copiedBytes + space.reserveBytes;
    return space.freeBytes < neededBytes
        ? { neededBytes, freeBytes: space.freeBytes }
        : null;
}

/** Counts the bytes of the whole lot, one film after the other. */
function progressOf(
    films: readonly FilmToMove[],
    signal: AbortSignal,
    onProgress: RelocationAsk['onProgress']
): (film: FilmToMove) => RelocationWatch {
    const totalBytes = films.reduce((sum, film) => sum + bytesOf(film), 0);
    let before = 0;
    return (film) => {
        const start = before;
        before += bytesOf(film);
        return {
            signal,
            onBytes: (bytes) =>
                onProgress({
                    downloadId: film.id,
                    movedBytes: start + bytes,
                    totalBytes,
                }),
        };
    };
}

async function moveFilm(
    film: FilmToMove,
    folder: string,
    watch: RelocationWatch
): Promise<ElectronDownloadFileRelocation> {
    const { id } = film;
    let move: FileMove | undefined;
    try {
        watch.signal.throwIfAborted();
        const files = await freePlaces(film, folder);
        await noteMove((move = { id, files }));
        let placed = 0;
        for (const file of files) {
            const start = placed;
            await placeFile(file.from, file.to, {
                signal: watch.signal,
                onBytes: (bytes) => watch.onBytes(start + bytes),
            });
            placed += file.bytes;
        }
        await pointRowAt(id, files);
    } catch (error) {
        const reason = reasonOf(error);
        if (reason !== 'stopped')
            console.error('[Downloads] A file could not be moved:', error);
        if (move) await settleMove(move, 'from');
        return { id, moved: false, reason };
    }
    return (await settleMove(move, 'to'))
        ? { id, moved: true }
        : { id, moved: true, leftover: true };
}

/** « film.mkv », else « film (1).mkv »…: nothing there is ever replaced. */
async function freePlaces(
    film: FilmToMove,
    folder: string
): Promise<MovedFile[]> {
    const { name, ext } = parse(film.path);
    for (let suffix = 0; ; suffix++) {
        const to = join(
            folder,
            suffix === 0 ? name + ext : `${name} (${suffix})${ext}`
        );
        const files = filesAt(film, film.subtitles, to);
        const paths = files.flatMap((f) => [
            f.to,
            getPartialDownloadPath(f.to),
        ]);
        if (!(await isAnyThere(paths)) && !(await isPathClaimed(to, film.id)))
            return files;
    }
}

async function isAnyThere(paths: readonly string[]): Promise<boolean> {
    for (const path of paths) {
        try {
            await lstat(path);
            return true;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
    }
    return false;
}

function reasonOf(error: unknown): ElectronDownloadUnmovedReason {
    if (error instanceof FileTooLargeForDiskError) return 'too-large';
    if (error instanceof DownloadRowChangedError) return 'not-found';
    const { name, code } = error as NodeJS.ErrnoException;
    if (name === 'AbortError') return 'stopped';
    if (code === 'ENOSPC') return 'no-room';
    return code === 'EBUSY' || code === 'EPERM' || code === 'EACCES'
        ? 'in-use'
        : 'failed';
}
