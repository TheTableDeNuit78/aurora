import type { TmdbPlatformRow } from '@iptvnator/shared/tmdb';

/** A platform as the page shows it: its name, and TMDB's ids for it. */
export interface CatalogPlatform {
    readonly key: string;
    readonly label: string;
    readonly ids: readonly number[];
}

interface KnownPlatform extends CatalogPlatform {
    /** TMDB's names for it, as `plainName` writes them. */
    readonly names: readonly string[];
}

/**
 * The platforms Films and Series offer, in the row's order: the subscriptions
 * and the free channels people name. TMDB lists more than seventy in France,
 * shops and « … Amazon Channel » twins included. Told by TMDB's id or by its
 * name: the id outlives a new name (« Apple TV+ », « HBO Max »), the name
 * finds an offer added since. Only those the list read from TMDB has are
 * shown: one that leaves France leaves the row.
 */
const KNOWN_PLATFORMS: readonly KnownPlatform[] = [
    {
        key: 'netflix',
        label: 'Netflix',
        ids: [8, 1796],
        names: [
            'netflix',
            'netflix basic with ads',
            'netflix standard with ads',
        ],
    },
    {
        key: 'prime-video',
        label: 'Prime Video',
        ids: [119],
        names: ['amazon prime video', 'amazon prime video with ads'],
    },
    { key: 'disney', label: 'Disney+', ids: [337], names: ['disney plus'] },
    {
        key: 'hbo-max',
        label: 'HBO Max',
        ids: [1899],
        names: ['hbo max', 'max'],
    },
    { key: 'canal', label: 'Canal+', ids: [381], names: ['canal plus'] },
    {
        key: 'apple-tv',
        label: 'Apple TV+',
        ids: [350],
        // Never « apple tv » alone: that is the shop's name too (id 2).
        names: ['apple tv plus'],
    },
    {
        key: 'paramount',
        label: 'Paramount+',
        ids: [531],
        names: ['paramount plus'],
    },
    {
        key: 'crunchyroll',
        label: 'Crunchyroll',
        ids: [283],
        names: ['crunchyroll'],
    },
    {
        key: 'adn',
        label: 'ADN',
        ids: [415],
        names: [
            'anime digital network',
            'anime digital networks',
            'animation digital network',
        ],
    },
    { key: 'france-tv', label: 'France TV', ids: [236], names: ['france tv'] },
    { key: 'arte', label: 'Arte', ids: [234], names: ['arte'] },
];

/**
 * The row of a screen's first visit, until TMDB answers: those it listed in
 * France for the films and for the series alike on 24 Dec 2026, all of them
 * but France TV.
 */
export const LISTED_PLATFORMS: readonly CatalogPlatform[] =
    KNOWN_PLATFORMS.filter(({ key }) => key !== 'france-tv').map(
        ({ key, label, ids }) => ({ key, label, ids })
    );

/** « Canal+ » and « Canal Plus » alike: small letters, one space apart. */
function plainName(name: string): string {
    return name
        .toLowerCase()
        .replace(/\+/g, ' plus ')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

/** The known platforms TMDB lists, each with every id it goes by. */
export function knownPlatformsOf(
    rows: readonly TmdbPlatformRow[]
): CatalogPlatform[] {
    const shown: CatalogPlatform[] = [];
    for (const { key, label, ids: known, names } of KNOWN_PLATFORMS) {
        const ids = rows
            .filter(
                (row) =>
                    known.includes(row.provider_id) ||
                    names.includes(plainName(row.provider_name ?? ''))
            )
            .map((row) => row.provider_id)
            .sort((a, b) => a - b);
        if (ids.length > 0) shown.push({ key, label, ids });
    }
    return shown;
}
