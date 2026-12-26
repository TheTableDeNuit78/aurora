import { extname } from 'node:path';

const VIDEOS: ReadonlySet<string> = new Set([
    '.avi',
    '.divx',
    '.flv',
    '.m2ts',
    '.m4v',
    '.mkv',
    '.mov',
    '.mp4',
    '.mpeg',
    '.mpg',
    '.mts',
    '.rmvb',
    '.ts',
    '.webm',
    '.wmv',
]);

/** Put in a folder, it leaves it out: Jellyfin's own mark. */
export const IGNORE_MARK = '.ignore';

/** Where Windows, a game or a disc keeps videos that are not films. */
const NEVER_FILMS: ReadonlySet<string> = new Set([
    '$recycle.bin',
    'appdata',
    'bdmv',
    'epic games',
    'node_modules',
    'program files',
    'program files (x86)',
    'programdata',
    'steamapps',
    'system volume information',
    'video_ts',
    'windows',
    'windowsapps',
    'xboxgames',
]);

/** Beside a film, not the film. */
const EXTRAS: ReadonlySet<string> = new Set([
    'behind the scenes',
    'bonus',
    'deleted scenes',
    'extras',
    'featurettes',
    'sample',
    'samples',
    'trailers',
]);
const EXTRA_FILE =
    /(?:^|[\s._-])(?:sample|trailer|bande[\s._-]annonce)\.[^.]+$/i;

/**
 * What the old Aurora recorded: « FR - FRANCE 3 HEVC - 2026-09-20 20h37.ts ».
 * Hugo, 20 Sept 2026: « il compte une chaine tv comme un film pas normal ».
 */
const OLD_RECORDING = / - \d{4}-\d{2}-\d{2} \d{2}h\d{2}(?:\.p\d+)?\.ts$/;

/** A video that is a film or an episode, as far as its name tells. */
export function isFilmFile(name: string): boolean {
    return (
        VIDEOS.has(extname(name).toLowerCase()) &&
        !name.startsWith('.') &&
        !EXTRA_FILE.test(name) &&
        !OLD_RECORDING.test(name)
    );
}

export function isSkippedFolder(name: string): boolean {
    const folder = name.toLowerCase();
    return (
        folder.startsWith('.') ||
        // The pieces of a stream the old Aurora was downloading.
        folder.endsWith('.hls') ||
        NEVER_FILMS.has(folder) ||
        EXTRAS.has(folder)
    );
}
