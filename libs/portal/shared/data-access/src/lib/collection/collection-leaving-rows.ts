import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';

type Rows = UnifiedCollectionItem[];

/**
 * The rows taken off a collection at the click, while the base follows
 * (5-FAVORIS-HISTORIQUE-OTER-AU-CLIC-F1): a list read meanwhile still holds
 * them, and a refused one goes back to its place.
 */
export class LeavingRows {
    /** Each with the last rows read, those of another list included. */
    private readonly leaving = new Map<string, Rows>();
    /** Those saved since: the reading under way may be from before. */
    private readonly left = new Set<string>();

    takeOff(uid: string, rows: Rows): Rows {
        this.leaving.set(uid, rows);
        return rows.filter((row) => row.uid !== uid);
    }

    /** What is read from here on knows the rows saved so far. */
    readingStarts(): void {
        this.left.clear();
    }

    /** What was just read, less the rows on their way out. */
    outOf(read: Rows): Rows {
        if (this.leaving.size + this.left.size === 0) return read;
        for (const uid of this.leaving.keys()) this.leaving.set(uid, read);
        return read.filter(
            (row) => !this.leaving.has(row.uid) && !this.left.has(row.uid)
        );
    }

    saved(uid: string): void {
        this.leaving.delete(uid);
        this.left.add(uid);
    }

    /**
     * How the refused row goes back: after its nearest neighbour from before
     * that is still there. `null` when the screen shows another list.
     */
    refused(uid: string): ((shown: Rows) => Rows) | null {
        const rows = this.leaving.get(uid) ?? [];
        this.leaving.delete(uid);
        const from = rows.findIndex((row) => row.uid === uid);
        if (from === -1) return null;
        return (shown) => {
            const places = new Map(shown.map((row, i) => [row.uid, i]));
            if (places.has(uid)) return shown;
            const before = rows
                .slice(0, from)
                .reverse()
                .find((row) => places.has(row.uid));
            const place = before ? (places.get(before.uid) ?? 0) + 1 : 0;
            return [
                ...shown.slice(0, place),
                rows[from],
                ...shown.slice(place),
            ];
        };
    }
}
