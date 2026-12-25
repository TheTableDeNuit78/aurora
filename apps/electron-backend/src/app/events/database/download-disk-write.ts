import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import {
    getPartialDownloadSize,
    type ReservedPartialDownloadFile,
} from './download-file-path';
import type { DownloadTask, TransferProgress } from './download-task';
import { getNetworkErrorCode } from './download-transfer-errors';

const DISK_FULL_CODES = new Set(['EDQUOT', 'ENOSPC']);

/**
 * The disk refused the writing (full, unplugged, failing) while the response
 * was sound: what is already written is as good as after a network cut, so a
 * retry continues it. Never reconnected on its own — the disk would refuse
 * the next byte too. `progress` is null when there is nothing to keep.
 */
export class DiskWriteError extends Error {
    readonly diskFull: boolean;

    constructor(
        readonly progress: TransferProgress | null,
        diskCode: string
    ) {
        const diskFull = DISK_FULL_CODES.has(diskCode);
        super(
            diskFull
                ? `DOWNLOAD_DISK_FULL (${diskCode}): Free some space, then Retry`
                : `DOWNLOAD_DISK_WRITE_FAILED (${diskCode}): Check the disk, then Retry`
        );
        this.diskFull = diskFull;
    }
}

/**
 * Tells a refusal of the disk from a response that failed or was stopped:
 * `pipeline` takes the output down with it, so an error of the output only
 * counts while the response is sound. `errored` does not tell: on a pause,
 * axios emits the error, then destroys the response without one. An ended
 * response is sound, and its last bytes may still be refused. To call before
 * `pipeline`.
 */
export function watchDiskRefusal(
    readable: Readable,
    output: Writable
): () => boolean {
    let refused = false;
    output.once('error', () => {
        refused = !readable.readableAborted;
    });
    return () => refused;
}

export function toDiskWriteError(
    error: unknown,
    task: DownloadTask,
    reservation: ReservedPartialDownloadFile,
    known: { totalBytes: number | null; writtenBytes: number }
): DiskWriteError {
    const diskCode = getNetworkErrorCode(error);
    if (!DISK_FULL_CODES.has(diskCode)) {
        // A full disk wrote every byte it counts. One that failed or was
        // unplugged may have lost the last ones: without the validator, the
        // retry compares the tail with the server's before continuing it.
        task.resumeValidator = null;
    }

    const sizeOnDisk = readSizeOnDisk(reservation);
    if (sizeOnDisk === 0) {
        return new DiskWriteError(null, diskCode);
    }
    const bytesDownloaded = sizeOnDisk ?? known.writtenBytes;
    return new DiskWriteError(
        {
            bytesDownloaded,
            // A total the bytes have reached is not one: an N/N row would be
            // finalized without a request (`getCompletedPartialProgress`).
            totalBytes:
                known.totalBytes !== null && bytesDownloaded < known.totalBytes
                    ? known.totalBytes
                    : null,
        },
        diskCode
    );
}

/** Null when the disk cannot tell: it is gone, or no longer answers. */
function readSizeOnDisk(
    reservation: ReservedPartialDownloadFile
): number | null {
    try {
        const size = getPartialDownloadSize(reservation.path);
        return size > 0 || existsSync(dirname(reservation.path)) ? size : null;
    } catch {
        return null;
    }
}
