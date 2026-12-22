/** The ids a grid card can be known by. */
export interface GridTitleIdSource {
    readonly xtream_id?: number | string;
    readonly series_id?: number | string;
    readonly stream_id?: number | string;
}

/**
 * Whether `item` is in `ids`, as a title's list keeps it (`mutedTitleIdOf`):
 * its provider id, else a series' own, else the stream's. Null or empty
 * holds nothing. The grid's muted, opened and unchecked marks read it.
 */
export function inGridTitleIds(
    ids: ReadonlySet<string> | null,
    item: GridTitleIdSource,
    type: string
): boolean {
    if (!ids?.size) return false;
    const id =
        item.xtream_id ?? (type === 'series' ? item.series_id : item.stream_id);
    return id != null && id !== '' && ids.has(String(id));
}
