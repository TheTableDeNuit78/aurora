import {
    resolvePortalActivityWatchKind,
    type PortalActivityItem,
    type PortalAddedItem,
    type PortalFavoriteItem,
    type PortalRecentItem,
} from '@iptvnator/shared/interfaces';

/** Slides the cinematic hero rotates through, at most (Aurora's showcase: 5). */
export const HERO_SLIDE_LIMIT = 5;

/**
 * Auto-advance interval; the active dot fills over the same duration
 * (Aurora's showcase: 6 s a title).
 */
export const HERO_ROTATION_MS = 6_000;

/**
 * Why a title is on the hero, which decides its eyebrow and actions:
 * - `added` — the catalog's newest films and series, drawn for the launch:
 *   the old Aurora's showcase
 * - `continue` / `favorite` — the user's own titles, only for the places
 *   the newest ones leave empty (no Xtream account, or too few additions)
 * - `recent` — last-resort fallback: the film or series watched last
 *
 * Films and series only, never a channel, as the old Aurora's showcase
 * (« Cinq titres, films et séries mêlés », `notes/ecrans-ancien/accueil.md`;
 * Hugo, 17 Nov 2026 at 20:22: « dans la vitrine que des films et serie pas
 * de direct , faire comme l'ancien projet » ; 20:34: « fais comme l'ancien
 * projet pour la vitrine »): IPTVnator's « on air » live slide is gone.
 */
export type DashboardHeroSlideKind =
    'continue' | 'favorite' | 'added' | 'recent';

export type DashboardHeroSource =
    | { readonly kind: 'continue' | 'recent'; readonly item: PortalRecentItem }
    | { readonly kind: 'favorite'; readonly item: PortalFavoriteItem }
    | { readonly kind: 'added'; readonly item: PortalAddedItem };

export interface DashboardHeroSourceInput {
    /** Unfinished movies/series, most recent first. */
    readonly continueItems: readonly PortalRecentItem[];
    /** Favourite movies/series. */
    readonly favorites: readonly PortalFavoriteItem[];
    /** The newest films and series, in the launch's draw order. */
    readonly recentlyAdded: readonly PortalAddedItem[];
    /** The film or series watched last, used only when nothing else qualifies. */
    readonly mostRecent: PortalRecentItem | null;
    /**
     * Whether a title may take a place: false leaves it out, and the next of
     * its kind takes the place (the showcase never stands a poster upright:
     * a title with no wide image is left out). Every title, when absent.
     */
    readonly canFeature?: (source: DashboardHeroSource) => boolean;
}

/** None of the user's own titles: the newest ones are not read yet. */
export const HERO_NO_OWN_TITLES = {
    continueItems: [],
    favorites: [],
    mostRecent: null,
} satisfies Partial<DashboardHeroSourceInput>;

/** One title, whichever list it came from. */
export function dashboardHeroItemKey(
    item: Pick<PortalActivityItem, 'playlist_id' | 'type' | 'xtream_id' | 'id'>
): string {
    return `${item.playlist_id}::${item.type}::${item.xtream_id ?? item.id}`;
}

/**
 * The showcase's five places: film, series, film, series, film — three
 * films and two series every time, as the old Aurora's (its D599; Hugo, 17
 * Nov 2026 at 20:33: « dans la vitrine 3 films 2 series tout le temps »).
 * When one side runs short, the other fills its places.
 */
export const HERO_SLOT_TYPES = [
    'movie',
    'series',
    'movie',
    'series',
    'movie',
] as const;

/** A series as the slide labels it: a Stalker show stored as VOD counts. */
const isSeries = (source: DashboardHeroSource) =>
    (resolvePortalActivityWatchKind(source.item) ?? source.item.type) ===
    'series';

const slotsOf = (series: boolean) =>
    HERO_SLOT_TYPES.filter((type) => (type === 'series') === series).length;

/**
 * The rotation mix. The newest films and series come first, in the
 * launch's draw order; the user's own titles (to resume first, then a
 * favourite, in turn) only fill what they leave. The five places are then
 * laid out film, series, film, series, film, each taking the best-ranked
 * title of its kind. A title never appears twice, and a channel never gets
 * a place, whichever list it comes from.
 */
export function pickDashboardHeroSources(
    input: DashboardHeroSourceInput
): DashboardHeroSource[] {
    const seen = new Set<string>();
    const ranked: DashboardHeroSource[] = [];
    const enough = () =>
        ranked.filter(isSeries).length >= slotsOf(true) &&
        ranked.filter((source) => !isSeries(source)).length >= slotsOf(false);
    const push = (source: DashboardHeroSource | null) => {
        if (
            !source ||
            source.item.type === 'live' ||
            (input.canFeature && !input.canFeature(source))
        ) {
            return;
        }
        const key = dashboardHeroItemKey(source.item);
        if (seen.has(key)) {
            return;
        }
        seen.add(key);
        ranked.push(source);
    };
    const continueAt = (index: number) => {
        const item = input.continueItems[index];
        return item ? ({ kind: 'continue', item } as const) : null;
    };
    const favoriteAt = (index: number) => {
        const item = input.favorites[index];
        return item ? ({ kind: 'favorite', item } as const) : null;
    };

    input.recentlyAdded.forEach((item) => push({ kind: 'added', item }));
    // Ends once each kind has its places, or both lists have run out.
    for (let index = 0; !enough(); index++) {
        const next = [continueAt(index), favoriteAt(index)];
        if (next.every((source) => source === null)) {
            break;
        }
        next.forEach(push);
    }

    if (ranked.length === 0 && input.mostRecent) {
        push({ kind: 'recent', item: input.mostRecent });
    }
    return layOutHeroSlots(ranked);
}

/** Each place takes the best-ranked title of its kind, else of the other. */
function layOutHeroSlots(
    ranked: readonly DashboardHeroSource[]
): DashboardHeroSource[] {
    const series = ranked.filter(isSeries);
    const films = ranked.filter((source) => !isSeries(source));
    const slides: DashboardHeroSource[] = [];
    for (const type of HERO_SLOT_TYPES) {
        const [mine, other] =
            type === 'series' ? [series, films] : [films, series];
        const next = mine.shift() ?? other.shift();
        if (next) {
            slides.push(next);
        }
    }
    return slides;
}
