import { eq } from 'drizzle-orm';
import { app } from 'electron';
import {
    lstat,
    mkdir,
    readFile,
    rename,
    unlink,
    writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { getDatabase } from '../../database/connection';
import * as schema from '../../database/schema';
import { broadcastDownloadUpdate } from './download-broadcast';
import { getPartialDownloadPath } from './download-file-path';

/**
 * Idea 145: a film on its way to another folder is written down before it
 * leaves, and struck out once it is in one place only. Whatever cuts the move
 * — « Arrêter », a full disk, the PC switched off — the same `settleMove` ends
 * it: the row says which place counts, the other one is emptied. A file is
 * only ever deleted while its twin, of the same size, is at the kept place.
 */

export interface MovedFile {
    readonly from: string;
    readonly to: string;
    readonly bytes: number;
}

export interface FileMove {
    readonly id: number;
    /** The film first, then its subtitles. */
    readonly files: readonly MovedFile[];
}

/** The rows whose file is on its way: nothing else may touch it. */
const onTheWay = new Set<number>();

export function isFileOnTheWay(id: number): boolean {
    return onTheWay.has(id);
}

export async function whileOnTheWay<T>(
    ids: readonly number[],
    work: () => Promise<T>
): Promise<T> {
    for (const id of ids) onTheWay.add(id);
    try {
        return await work();
    } finally {
        for (const id of ids) onTheWay.delete(id);
    }
}

function journalPath(): string {
    return join(app.getPath('userData'), 'download-relocations.json');
}

function isMovedFile(value: unknown): value is MovedFile {
    const file = value as MovedFile | null;
    return (
        typeof file?.from === 'string' &&
        typeof file.to === 'string' &&
        Number.isSafeInteger(file.bytes)
    );
}

function isFileMove(value: unknown): value is FileMove {
    const move = value as FileMove | null;
    return (
        Number.isSafeInteger(move?.id) &&
        Array.isArray(move?.files) &&
        move.files.length > 0 &&
        move.files.every(isMovedFile)
    );
}

async function readMoves(): Promise<FileMove[]> {
    try {
        const stored: unknown = JSON.parse(
            await readFile(journalPath(), 'utf8')
        );
        return Array.isArray(stored) ? stored.filter(isFileMove) : [];
    } catch {
        return [];
    }
}

async function writeMoves(moves: readonly FileMove[]): Promise<void> {
    const path = journalPath();
    if (moves.length === 0) {
        await unlink(path).catch(() => undefined);
        return;
    }
    await mkdir(dirname(path), { recursive: true });
    await writeFile(`${path}.tmp`, JSON.stringify(moves), 'utf8');
    await rename(`${path}.tmp`, path);
}

/** To call before the first byte moves. */
export async function noteMove(move: FileMove): Promise<void> {
    await writeMoves([...(await readMoves()), move]);
}

/**
 * Ends a move: only the files at the place the row says are left. False when
 * one could not go (a player holds it): the move stays written down, for the
 * next start.
 */
export async function settleMove(
    move: FileMove,
    kept: 'from' | 'to'
): Promise<boolean> {
    let settled = true;
    for (const file of move.files) {
        if (!(await settleFile(file, kept))) settled = false;
    }
    if (settled) {
        const done = JSON.stringify(move);
        await writeMoves(
            (await readMoves()).filter(
                (other) => JSON.stringify(other) !== done
            )
        );
    }
    return settled;
}

async function settleFile(
    file: MovedFile,
    kept: 'from' | 'to'
): Promise<boolean> {
    const keptPath = kept === 'from' ? file.from : file.to;
    const otherPath = kept === 'from' ? file.to : file.from;
    const partial = getPartialDownloadPath(file.to);
    try {
        // Two disks each write their names in their own time: the power cut,
        // the old file may be gone and the new one still have its provisional
        // name. The last copy is never deleted, it takes its own name.
        if (
            !(await isThatFile(file.from, file.bytes)) &&
            !(await isThatFile(file.to, file.bytes)) &&
            (await isThatFile(partial, file.bytes))
        ) {
            await rename(partial, file.to);
        } else {
            await unlink(partial).catch(ignoreMissing);
        }
        if (!(await isThatFile(otherPath, file.bytes))) return true;
        if (await isThatFile(keptPath, file.bytes)) await unlink(otherPath);
        else await rename(otherPath, keptPath);
        return true;
    } catch (error) {
        console.error('[Downloads] A moved file could not be tidied:', error);
        return false;
    }
}

function ignoreMissing(error: unknown): void {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
}

async function isThatFile(path: string, bytes: number): Promise<boolean> {
    try {
        const stats = await lstat(path);
        return (
            stats.isFile() && !stats.isSymbolicLink() && stats.size === bytes
        );
    } catch (error) {
        ignoreMissing(error);
        return false;
    }
}

/**
 * At startup, and before another move: ends those the last session left. A row
 * gone, or moved again since, proves nothing about the two places: neither is
 * touched.
 */
export async function settleLeftMoves(): Promise<void> {
    const moves = await readMoves();
    if (moves.length === 0) return;
    const db = await getDatabase();
    const unproven: FileMove[] = [];
    for (const move of moves) {
        const [row] = await db
            .select({ filePath: schema.downloads.filePath })
            .from(schema.downloads)
            .where(eq(schema.downloads.id, move.id))
            .limit(1);
        const [film] = move.files;
        if (row?.filePath === film.to) await settleMove(move, 'to');
        else if (row?.filePath === film.from) await settleMove(move, 'from');
        else unproven.push(move);
    }
    if (unproven.length > 0) {
        const dropped = new Set(unproven.map((move) => JSON.stringify(move)));
        await writeMoves(
            (await readMoves()).filter(
                (move) => !dropped.has(JSON.stringify(move))
            )
        );
    }
    // The page may have read the rows while a file was at neither place.
    broadcastDownloadUpdate();
}
