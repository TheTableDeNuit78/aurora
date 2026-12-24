import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';

type PositionId = Pick<PlaybackPositionData, 'contentXtreamId' | 'contentType'>;

const keyOf = (id: PositionId) => `${id.contentType}:${id.contentXtreamId}`;

/** The row a write leaves: a field it gives no value keeps the stored one. */
function writtenRow(
    held: PlaybackPositionData | undefined,
    data: PlaybackPositionData
): PlaybackPositionData {
    const row = { ...held, ...data, updatedAt: new Date().toISOString() };
    for (const field of Object.keys(data) as (keyof PlaybackPositionData)[]) {
        if (field !== 'updatedAt' && data[field] == null) {
            Object.assign(row, { [field]: held?.[field] });
        }
    }
    return row;
}

/**
 * Each account's positions as its last whole read brought them, every
 * confirmed write carried in: what a page shows on its first image, while
 * the storage is read again and has the last word
 * (5-HISTORIQUE-REPRENDRE-DES-LA-1RE-IMAGE-F3). Never read for a decision.
 */
export class KeptPlaybackPositions {
    private readonly accounts = new Map<
        string,
        Map<string, PlaybackPositionData>
    >();
    /** Writes confirmed per account: a read tells whether one crossed it. */
    private readonly writes = new Map<string, number>();

    of(playlistId: string): readonly PlaybackPositionData[] | undefined {
        const rows = this.accounts.get(playlistId);
        return rows && [...rows.values()];
    }

    /**
     * Keeps a whole read, and gives it back as it came. One that a write
     * crossed may have been answered before it: the rows held stay.
     */
    async read(
        playlistId: string,
        answer: Promise<PlaybackPositionData[]>
    ): Promise<PlaybackPositionData[]> {
        const writes = this.writes.get(playlistId);
        const rows = await answer;
        if (Array.isArray(rows) && this.writes.get(playlistId) === writes) {
            this.accounts.set(
                playlistId,
                new Map(rows.map((row) => [keyOf(row), row]))
            );
        }
        return rows;
    }

    saved(playlistId: string, items: readonly PlaybackPositionData[]): void {
        const rows = this.written(playlistId);
        for (const item of items) {
            const key = keyOf(item);
            rows?.set(key, writtenRow(rows.get(key), item));
        }
    }

    cleared(playlistId: string, items: readonly PositionId[]): void {
        const rows = this.written(playlistId);
        for (const item of items) rows?.delete(keyOf(item));
    }

    /** Everything was replaced: nothing is known until the next read. */
    replaced(playlistId: string): void {
        this.written(playlistId);
        this.accounts.delete(playlistId);
    }

    private written(playlistId: string) {
        this.writes.set(playlistId, (this.writes.get(playlistId) ?? 0) + 1);
        return this.accounts.get(playlistId);
    }
}
