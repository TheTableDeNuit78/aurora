/**
 * Idea 132: a download stopped because its disk lacks room. Its row is
 * paused, and this word, with the free bytes it waits for, is its
 * `errorMessage`: the wait outlives a restart without a column of its own,
 * and a pause by hand, which writes no message, ends it.
 */
const WAITS_FOR_SPACE = /^DOWNLOAD_WAITS_FOR_SPACE \((\d+)\)/;

export function waitsForSpaceMessage(neededBytes: number): string {
    return `DOWNLOAD_WAITS_FOR_SPACE (${Math.ceil(neededBytes)}): Free some space, it then resumes`;
}

/** The free bytes a row waits for; `null` when it waits for no room. */
export function spaceNeeded(row: {
    readonly status: string;
    readonly errorMessage?: string | null;
}): number | null {
    const needed =
        row.status === 'paused'
            ? WAITS_FOR_SPACE.exec(row.errorMessage ?? '')
            : null;
    return needed ? Number(needed[1]) : null;
}

/** What `DOWNLOADS_DISK_SPACE` answers. */
export interface ElectronDownloadDiskSpace {
    /** Free on the disk of the download folder; `null` when it cannot tell. */
    freeBytes: number | null;
    /** The rows waiting for room whose disk has it again, in queue order. */
    ready: number[];
}
