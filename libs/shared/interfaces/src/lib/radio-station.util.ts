/**
 * Aurora has no radio (Hugo, 17 Nov 2026 at 03:16: remove it, with
 * everything it touches; radio stations of an M3U list are hidden).
 *
 * An M3U list marks a station with `radio="true"` (the parser keeps the
 * attribute as a string), and Aurora's collection rows copy that flag. This
 * is the one place that recognises such a row, so every entry point (import,
 * refresh, the channel store, favorites, recently viewed, global search)
 * drops it the same way.
 */
export function isRadioStation(
    item: { radio?: unknown } | null | undefined
): boolean {
    const flag = item?.radio;
    if (flag === true) {
        return true;
    }
    return typeof flag === 'string' && flag.trim().toLowerCase() === 'true';
}

/**
 * Returns the items that are not radio stations. The same array comes back
 * when nothing is dropped, so callers that compare references see no change.
 */
export function withoutRadioStations<T extends { radio?: unknown }>(
    items: readonly T[]
): T[] {
    for (let index = 0; index < items.length; index++) {
        if (isRadioStation(items[index])) {
            return items.filter((item) => !isRadioStation(item));
        }
    }
    return items as T[];
}
