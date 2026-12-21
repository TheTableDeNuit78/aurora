/**
 * The account's search on a phone held upright, as its mock-up draws it
 * (`notes/maquettes-appareils/maquettes/recherche.html:181-227`; Hugo, 7 Dec
 * 2026 at 19:53: « fait les autres ecrans de telephone » ; 8 Dec at 01:42:
 * « finir vite les ecrans pour le tel sans erreurs »): the results by type,
 * Films, Séries, then TV en direct, each with its count. On the PC, the one
 * mixed grid stays as it is.
 *
 * Whether the phone is upright: `phoneUpright()` of `@iptvnator/ui/components`
 * (`season-container/phone-upright.ts`), the one copy of the shell's question.
 */
export type SearchPhoneGroupKind = 'movie' | 'series' | 'live';

/** One type of result on the phone: its title, its count, what is drawn. */
export interface SearchPhoneGroup<T> {
    readonly kind: SearchPhoneGroupKind;
    readonly titleKey: string;
    /** Every result of this type, drawn or still to come. */
    readonly count: number;
    /** The ones drawn so far (the window grows as the page scrolls). */
    readonly items: readonly T[];
}

/** The mock-up's order: Films, Séries, TV en direct. */
const KINDS: readonly SearchPhoneGroupKind[] = ['movie', 'series', 'live'];

/** The filters' own words (`filterConfig`), as titles. */
const TITLE_KEYS: Readonly<Record<SearchPhoneGroupKind, string>> = {
    movie: 'PORTALS.SIDEBAR.MOVIES',
    series: 'PORTALS.SIDEBAR.SERIES',
    live: 'PORTALS.SIDEBAR.LIVE_TV',
};

/**
 * A result's group. What is neither a film nor a series is a channel, as
 * `SearchResultsComponent.selectItem` opens it.
 */
export function searchPhoneGroupKind(type: string): SearchPhoneGroupKind {
    return type === 'movie' ? 'movie' : type === 'series' ? 'series' : 'live';
}

function byKind<T extends { readonly type: string }>(
    items: readonly T[]
): Record<SearchPhoneGroupKind, T[]> {
    const groups: Record<SearchPhoneGroupKind, T[]> = {
        movie: [],
        series: [],
        live: [],
    };
    for (const item of items) {
        groups[searchPhoneGroupKind(item.type)].push(item);
    }
    return groups;
}

/**
 * The results in their groups' order, each group keeping the search's own
 * order: the render window, cut from this list, grows at the bottom of the
 * page — the groups above never move and the next chunk is still asked for
 * by the page's end.
 */
export function orderedForPhone<T extends { readonly type: string }>(
    items: readonly T[]
): readonly T[] {
    const groups = byKind(items);
    return [...groups.movie, ...groups.series, ...groups.live];
}

/**
 * The phone's groups of what is drawn (`drawn`, a head of
 * `orderedForPhone(all)`), each with the count of all its results; a type
 * with nothing drawn has no group, so never an empty title.
 */
export function searchPhoneGroups<T extends { readonly type: string }>(
    drawn: readonly T[],
    all: readonly T[]
): SearchPhoneGroup<T>[] {
    const shown = byKind(drawn);
    const counts: Record<SearchPhoneGroupKind, number> = {
        movie: 0,
        series: 0,
        live: 0,
    };
    for (const item of all) {
        counts[searchPhoneGroupKind(item.type)]++;
    }
    return KINDS.filter((kind) => shown[kind].length > 0).map((kind) => ({
        kind,
        titleKey: TITLE_KEYS[kind],
        count: counts[kind],
        items: shown[kind],
    }));
}
