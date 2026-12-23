import { statfsSync } from 'node:fs';

/**
 * The room Chromium keeps on the disk for what the pages already downloaded:
 * in Aurora, nearly all posters and backdrops (idea 169, « Les images déjà
 * vues restent sur ton PC »).
 *
 * Left alone, Chromium stops at 320 MiB on Windows (`PreferredCacheSize`,
 * net/disk_cache/cache_util.cc): full after two weeks, it dropped the oldest
 * images and the app downloaded them again. A launch costs the same with more
 * room: Chromium reads the index of that cache, never the images one by one
 * (`BackendImpl::SyncInit`, net/disk_cache/blockfile/backend_impl.cc).
 */
export const SEEN_IMAGES_CACHE_BYTES = 1536 * 1024 * 1024;

/** Never more than a tenth of the free space, Chromium's own measure. */
const FREE_SPACE_SHARE = 10;

const DISK_CACHE_SIZE_SWITCH = 'disk-cache-size';

/** The slice of `Electron.CommandLine` this needs. */
export interface SeenImagesCommandLine {
    hasSwitch(name: string): boolean;
    appendSwitch(name: string, value: string): void;
}

/**
 * Gives the seen images their room; says whether it did. To call before the
 * first session exists, which reads the switch once.
 *
 * On a disk with little room left Chromium keeps its own choice: at the next
 * launch it empties a cache grown far past it, and the disk gets its room
 * back.
 */
export function keepSeenImages(
    commandLine: SeenImagesCommandLine,
    folder: string
): boolean {
    if (
        commandLine.hasSwitch(DISK_CACHE_SIZE_SWITCH) ||
        freeBytes(folder) < SEEN_IMAGES_CACHE_BYTES * FREE_SPACE_SHARE
    ) {
        return false;
    }
    commandLine.appendSwitch(
        DISK_CACHE_SIZE_SWITCH,
        String(SEEN_IMAGES_CACHE_BYTES)
    );
    return true;
}

/** 0 when nobody can say: the folder of a very first launch is not there. */
function freeBytes(folder: string): number {
    try {
        const disk = statfsSync(folder);
        return disk.bavail * disk.bsize;
    } catch {
        return 0;
    }
}
