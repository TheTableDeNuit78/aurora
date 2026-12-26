/**
 * « Mes fichiers » (Hugo, 25 Dec 2026 at 16:08): the films and episodes that
 * are already on his PC's disks and that Aurora did not download. They belong
 * to no account: their place in the film is kept apart (`PcLibraryPlace`).
 */

/** Where a file was left. */
export interface PcLibraryPlace {
    readonly positionSeconds: number;
    readonly durationSeconds: number;
    /** When it was watched last, in milliseconds. */
    readonly at: number;
}

/** A film's picture, in pixels. */
export interface PcLibraryVideoSize {
    readonly height: number;
    readonly width: number;
}

/** One film or episode. Never its place on the disk: opened by its `id`. */
export interface PcLibraryFile {
    readonly id: string;
    readonly kind: 'film' | 'episode';
    readonly title: string;
    readonly year?: number;
    /** An episode's series, as its file name or its `.nfo` says it. */
    readonly seriesTitle?: string;
    readonly season?: number;
    readonly episode?: number;
    /** From its `.nfo`: the film, or the episode's series. */
    readonly tmdbId?: number;
    readonly sizeBytes: number;
    readonly modifiedAt: number;
    /** A film's, read from the file behind the list: absent until then. */
    readonly durationSeconds?: number;
    /** A film's, read with its length: the only word on its quality. */
    readonly videoSize?: PcLibraryVideoSize;
    /** The picture beside it on the disk, at an address of this PC. */
    readonly posterUrl?: string;
    /** `false`: a format only the system's player reads. */
    readonly playsHere: boolean;
    readonly place?: PcLibraryPlace;
}

/** A folder he chose. */
export interface PcLibraryFolder {
    readonly path: string;
    /** Its disk is unplugged, or the folder is gone. */
    readonly missing: boolean;
}

export interface PcLibraryContents {
    readonly folders: readonly PcLibraryFolder[];
    readonly files: readonly PcLibraryFile[];
    /** The disk is being read: more may come. */
    readonly reading: boolean;
}

/** The page's side of it (`window.electron`); older preloads lack it. */
export interface PcLibraryBridge {
    /** What is known at once; the disk is read behind it. */
    pcLibraryGet?: () => Promise<PcLibraryContents>;
    /** « Rescanner »: answers once the disk has been read. */
    pcLibraryRescan?: () => Promise<PcLibraryContents>;
    /** Windows' own dialog; `null` when cancelled. */
    pcLibraryAddFolder?: () => Promise<PcLibraryContents | null>;
    /** Its files leave the list; nothing on the disk is touched. */
    pcLibraryRemoveFolder?: (path: string) => Promise<PcLibraryContents>;
    /** The address the app's own player reads it at; `null` when it is gone. */
    pcLibraryOpen?: (id: string) => Promise<string | null>;
    /** In the system's player; `false` when it is gone or refused. */
    pcLibraryOpenOutside?: (id: string) => Promise<boolean>;
    /** Its folder, in the Explorer. */
    pcLibraryReveal?: (id: string) => Promise<boolean>;
    pcLibrarySavePlace?: (
        id: string,
        place: Pick<PcLibraryPlace, 'durationSeconds' | 'positionSeconds'>
    ) => Promise<void>;
    onPcLibraryChanged?: (callback: () => void) => () => void;
}

const LOCAL_FILE = 'pc-file:';

/** A file of « Mes fichiers » as the player's `localFile`: never its path. */
export function pcLibraryLocalFile(id: string): string {
    return LOCAL_FILE + id;
}

/** Its `id`; `null` for any other `localFile` (a download's path). */
export function pcLibraryFileId(localFile: string | undefined): string | null {
    return localFile?.startsWith(LOCAL_FILE)
        ? localFile.slice(LOCAL_FILE.length)
        : null;
}
