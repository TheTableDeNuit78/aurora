import { type StalkerVodSource } from '@iptvnator/portal/stalker/data-access';

/** Portals can shift items between pages mid-append — drop duplicate ids. */
export function dedupeSearchResults(
    items: StalkerVodSource[]
): StalkerVodSource[] {
    const seenIds = new Set<string>();
    return items.filter((item) => {
        const id =
            item.id === undefined || item.id === null ? null : String(item.id);
        if (id === null) {
            return true;
        }
        if (seenIds.has(id)) {
            return false;
        }
        seenIds.add(id);
        return true;
    });
}
