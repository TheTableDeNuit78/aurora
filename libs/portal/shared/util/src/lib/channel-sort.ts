const CHANNEL_SORT_COLLATOR = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: 'base',
});

export type PortalChannelSortMode = 'server' | 'name-asc' | 'name-desc';

export const DEFAULT_PORTAL_CHANNEL_SORT_MODE: PortalChannelSortMode = 'server';

export function isPortalChannelSortMode(
    value: unknown
): value is PortalChannelSortMode {
    return value === 'server' || value === 'name-asc' || value === 'name-desc';
}

export function restorePortalChannelSortMode(
    storageKey: string,
    fallback: PortalChannelSortMode = DEFAULT_PORTAL_CHANNEL_SORT_MODE
): PortalChannelSortMode {
    const storedValue = localStorage.getItem(storageKey);
    return isPortalChannelSortMode(storedValue) ? storedValue : fallback;
}

export function persistPortalChannelSortMode(
    storageKey: string,
    mode: PortalChannelSortMode
): void {
    localStorage.setItem(storageKey, mode);
}

/** Translation key of the sort mode's menu label. */
export function getPortalChannelSortModeLabelKey(
    mode: PortalChannelSortMode
): string {
    if (mode === 'name-asc') {
        return 'WORKSPACE.SORT_NAME_ASC';
    }

    if (mode === 'name-desc') {
        return 'WORKSPACE.SORT_NAME_DESC';
    }

    return 'CHANNELS.SORT_SERVER_ORDER';
}

/**
 * The channels by name, either way, or as the provider sent them. Each name
 * is read once, not at each comparison: Direct's names are written without
 * their frames (idea 7), and re-reading them at each of the ~300 000
 * comparisons of Hugo's 21 735 channels cost 44-50 ms against 25-29 ms
 * (22 Nov 2026, `notes/fenetre-4-travail/cadres/mesure-tri.mjs`). The sort
 * stays stable: equal names keep the provider's order.
 */
export function sortPortalChannelItems<T>(
    items: readonly T[],
    mode: PortalChannelSortMode,
    getDisplayName: (item: T) => string | null | undefined
): readonly T[] {
    if (mode === 'server') {
        return items;
    }

    const direction = mode === 'name-asc' ? 1 : -1;
    return items
        .map((item) => ({ item, name: getDisplayName(item) ?? '' }))
        .sort(
            (a, b) => direction * CHANNEL_SORT_COLLATOR.compare(a.name, b.name)
        )
        .map(({ item }) => item);
}
