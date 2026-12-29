import { type FileHandle, open, rename, unlink } from 'node:fs/promises';
import {
    FAT32_FILE_LIMIT,
    FileTooLargeForDiskError,
    takesLargeFiles,
} from './download-disk-space';
import { getPartialDownloadPath } from './download-file-path';

const CHUNK_BYTES = 4 * 1024 ** 2;

export interface RelocationWatch {
    readonly signal: AbortSignal;
    /** The bytes of this file copied so far. */
    readonly onBytes: (bytes: number) => void;
}

/**
 * Puts a file at `to`, a free path. On the same disk it is renamed, at once.
 * On another one it is copied under a provisional name, checked, then named:
 * `to` never holds half a film. The old file is still there after a copy.
 */
export async function placeFile(
    from: string,
    to: string,
    watch: RelocationWatch
): Promise<void> {
    watch.signal.throwIfAborted();
    try {
        await rename(from, to);
        return;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    }
    const partial = getPartialDownloadPath(to);
    await copyWholeFile(from, partial, watch);
    await rename(partial, to);
}

/** Never over a file that is there; a copy cut short takes itself away. */
export async function copyWholeFile(
    from: string,
    to: string,
    watch: RelocationWatch
): Promise<void> {
    const source = await open(from, 'r');
    try {
        const before = await source.stat();
        const target = await open(to, 'wx');
        let whole = false;
        try {
            if (
                before.size > FAT32_FILE_LIMIT &&
                !(await takesLargeFiles(to))
            ) {
                throw new FileTooLargeForDiskError();
            }
            await pour(source, target, before.size, watch);
            await target.utimes(before.atime, before.mtime);
            // On the disk itself, not in its cache: the old file goes next.
            await target.sync();
            const copied = await target.stat();
            const after = await source.stat();
            if (
                copied.size !== before.size ||
                after.size !== before.size ||
                after.mtimeMs !== before.mtimeMs
            ) {
                throw new Error(`Incomplete copy of ${from}`);
            }
            whole = true;
        } finally {
            await target.close();
            if (!whole) await unlink(to).catch(() => undefined);
        }
    } finally {
        await source.close();
    }
}

/** Its first `size` bytes: a file that keeps growing would never end. */
async function pour(
    source: FileHandle,
    target: FileHandle,
    size: number,
    { signal, onBytes }: RelocationWatch
): Promise<void> {
    const chunk = Buffer.allocUnsafe(CHUNK_BYTES);
    let copied = 0;
    while (copied < size) {
        signal.throwIfAborted();
        const wanted = Math.min(CHUNK_BYTES, size - copied);
        const { bytesRead } = await source.read(chunk, 0, wanted, copied);
        if (bytesRead === 0) return;
        for (let written = 0; written < bytesRead;) {
            const { bytesWritten } = await target.write(
                chunk,
                written,
                bytesRead - written,
                copied + written
            );
            written += bytesWritten;
        }
        copied += bytesRead;
        onBytes(copied);
    }
}
