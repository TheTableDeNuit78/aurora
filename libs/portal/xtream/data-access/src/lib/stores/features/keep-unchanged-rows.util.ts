type Row = Record<string, unknown>;

/** Two rows with the same fields; a field left out is an `undefined` one. */
const sameRow = (before: Row, after: Row): boolean => {
    for (const field in after) {
        if (before[field] !== after[field]) return false;
    }
    for (const field in before) {
        if (before[field] !== after[field]) return false;
    }
    return true;
};

const idOf = (row: Row): unknown => row['id'] ?? row['xtream_id'];

/**
 * A list read again, with each row that did not change left the object it was,
 * and the very list shown when none did. What is kept with a row (the key
 * « Sans doublons » merges it by, its name ready to search) or with a list
 * (its order, its cards) then stays: the day's update reads the three lists
 * again for one title added, and Films worked all its titles out and drew its
 * cards once more, about 100 ms on Hugo's 9 500 films (24 Dec 2026).
 */
export function keepUnchangedRows<T extends object>(
    before: readonly T[],
    after: T[]
): T[] {
    let byId: Map<unknown, T> | null = null;
    let same = before.length === after.length;
    const kept = after.map((row, index) => {
        let old: T | undefined = before[index];
        // Titles added or gone above it: found by its id.
        if (!old || idOf(old as Row) !== idOf(row as Row)) {
            same = false;
            byId ??= new Map(before.map((each) => [idOf(each as Row), each]));
            old = byId.get(idOf(row as Row));
        }
        if (old && sameRow(old as Row, row as Row)) return old;
        same = false;
        return row;
    });
    return same ? (before as T[]) : kept;
}
