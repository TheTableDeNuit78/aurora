import { waitsForSpaceMessage } from '@iptvnator/shared/interfaces';
import { statfs, truncate } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import {
    type DiskWriteError,
    toDiskWriteError,
    watchDiskRefusal,
} from './download-disk-write';
import type { ReservedPartialDownloadFile } from './download-file-path';
import { abandonAnswer } from './download-not-a-film';
import type { DownloadTask, TransferProgress } from './download-task';
import { getNetworkErrorCode } from './download-transfer-errors';

const MIB = 1024 ** 2;
/**
 * What a download leaves free: the app's own database (favourites, progress)
 * is usually on the same disk, and Windows needs some too. 2 % on a small one.
 */
const RESERVE_BYTES = 512 * MIB;
const RESERVE_SHARE = 0.02;
const CHECK_EVERY_MS = 2_000;
/** The heaviest file of a FAT32 disk, the format of many USB sticks. */
export const FAT32_FILE_LIMIT = 2 ** 32 - 1;
/** Windows calls a file too heavy for the format a full disk (fastfat). */
const TOO_LARGE_CODES = new Set(['EFBIG', 'EINVAL', 'ENOSPC']);

export interface DiskSpace {
    freeBytes: number;
    reserveBytes: number;
}

/**
 * The disk lacks room: the row waits, paused, what is written kept, until the
 * disk has `neededBytes` free. `progress` counts what the disk holds.
 */
export class NotEnoughSpaceError extends Error {
    constructor(
        readonly progress: TransferProgress,
        neededBytes: number
    ) {
        super(waitsForSpaceMessage(neededBytes));
    }
}

export class FileTooLargeForDiskError extends Error {
    constructor() {
        super(
            'DOWNLOAD_TOO_LARGE_FOR_DISK: This disk takes no file over 4 GB, choose another folder'
        );
    }
}

/** `null` when the disk cannot tell: then nothing is refused for its sake. */
export async function readDiskSpace(folder: string): Promise<DiskSpace | null> {
    try {
        const { bavail, blocks, bsize } = await statfs(folder);
        const diskBytes = blocks * bsize;
        return diskBytes > 0
            ? {
                  freeBytes: bavail * bsize,
                  reserveBytes: Math.min(
                      RESERVE_BYTES,
                      Math.floor(diskBytes * RESERVE_SHARE)
                  ),
              }
            : null;
    } catch {
        return null;
    }
}

/**
 * To call once the size is known, before the file is opened: what is still to
 * come must fit beside the reserve. `retainedBytes` are on the disk already,
 * continued or rewritten, so they never count twice. Refused, the answer is
 * left unread.
 */
export async function refuseWithoutRoom(
    answer: Readable,
    task: DownloadTask,
    reservation: ReservedPartialDownloadFile,
    retainedBytes: number,
    totalBytes: number | null
): Promise<void> {
    const leftBytes =
        totalBytes === null ? 0 : Math.max(0, totalBytes - retainedBytes);
    if (totalBytes !== null && leftBytes === 0) return;

    const space = await readDiskSpace(dirname(reservation.path));
    if (!space) return;
    const neededBytes = leftBytes + space.reserveBytes;
    if (space.freeBytes < neededBytes) {
        abandonAnswer(answer);
        throw new NotEnoughSpaceError(
            {
                bytesDownloaded: retainedBytes,
                // This answer's total is not proven to be the partial's yet:
                // the one the row already had stays.
                totalBytes:
                    retainedBytes === 0
                        ? totalBytes
                        : unreached(task.totalBytes ?? null, retainedBytes),
            },
            neededBytes
        );
    }
    if (retainedBytes > 0 || leftBytes <= FAT32_FILE_LIMIT) return;
    if (await takesLargeFiles(reservation.partialPath)) return;
    abandonAnswer(answer);
    throw new FileTooLargeForDiskError();
}

/**
 * The disk itself is asked, by giving the empty file that size for a moment
 * (3 ms on NTFS): a FAT32 disk refuses at once, whatever its letter or share.
 * The room was just checked, so a refusal is about the format.
 */
export async function takesLargeFiles(partialPath: string): Promise<boolean> {
    try {
        await truncate(partialPath, FAT32_FILE_LIMIT + 1);
        await truncate(partialPath, 0);
        return true;
    } catch (error) {
        // Any other refusal: the writing itself will say it.
        return !TOO_LARGE_CODES.has(getNetworkErrorCode(error));
    }
}

/**
 * The disk during a transfer: `refused` once it refused the writing, or once
 * something else filled it — the answer is then stopped before Windows itself
 * lacks room. To call before `pipeline`, and to `stop` after it.
 */
export function watchDisk(
    answer: Readable,
    output: Writable,
    reservation: ReservedPartialDownloadFile
) {
    const refusedWriting = watchDiskRefusal(answer, output);
    let low = false;
    const stop = watchDiskSpace(reservation, () => {
        low = true;
        answer.destroy(
            Object.assign(new Error('The disk is almost full'), {
                code: 'ENOSPC',
            })
        );
    });
    return {
        refused: () => low || refusedWriting(),
        stop,
        toFailure: (
            error: unknown,
            task: DownloadTask,
            known: { totalBytes: number | null; writtenBytes: number }
        ) =>
            orWaitForRoom(
                toDiskWriteError(error, task, reservation, known),
                reservation,
                known.totalBytes,
                low
            ),
    };
}

/** Half the reserve is left. A disk that cannot tell is left alone. */
function watchDiskSpace(
    reservation: ReservedPartialDownloadFile,
    onLow: () => void
): () => void {
    let asking = false;
    let stopped = false;
    const timer = setInterval(() => {
        if (asking) return;
        asking = true;
        void readDiskSpace(dirname(reservation.path)).then((space) => {
            asking = false;
            if (!stopped && space && space.freeBytes < space.reserveBytes / 2) {
                onLow();
            }
        });
    }, CHECK_EVERY_MS);
    timer.unref();
    return () => {
        stopped = true;
        clearInterval(timer);
    };
}

/**
 * The disk refused the writing, or was nearly full (`low`): the row waits for
 * room when room is what lacks. Refused with room to spare (a quota, a failing
 * disk), it stays the failure it was: resumed on its own, it would fail in a
 * loop.
 */
async function orWaitForRoom(
    failure: DiskWriteError,
    reservation: ReservedPartialDownloadFile,
    totalBytes: number | null,
    low: boolean
): Promise<DiskWriteError | NotEnoughSpaceError> {
    if (!failure.diskFull) return failure;
    const space = await readDiskSpace(dirname(reservation.path));
    if (!space) return failure;

    const bytesDownloaded = failure.progress?.bytesDownloaded ?? 0;
    const neededBytes =
        Math.max(0, (totalBytes ?? 0) - bytesDownloaded) + space.reserveBytes;
    return low || space.freeBytes < neededBytes
        ? new NotEnoughSpaceError(
              {
                  bytesDownloaded,
                  totalBytes: unreached(totalBytes, bytesDownloaded),
              },
              neededBytes
          )
        : failure;
}

/** Never N/N: the completed-partial shortcut would finalize it unread. */
function unreached(totalBytes: number | null, bytes: number): number | null {
    return totalBytes !== null && bytes < totalBytes ? totalBytes : null;
}
