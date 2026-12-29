import type { PortalSeriesBadge } from '@iptvnator/portal/shared/util';
import {
    cardTitleTranslation,
    categoryLanguageShown,
    isLabelledHeardFrench,
    isNewTitle,
    type TitleCountries,
    titleDisplay,
    titleQualityTags,
} from '@iptvnator/shared/interfaces';
import {
    type GridPosterInitials,
    gridPosterInitials,
} from './grid-poster-initials';

/** What the old Aurora's Films card wrote on and under its poster. */
export interface GridCardLabels {
    /** Under the poster: the name without its language tag, the year kept. */
    readonly name: string;
    /** Framed on the poster's bottom right ("FR", "Québec"), or null. */
    readonly language: string | null;
    /** Stacked on the poster's top right ("4K", "HDR", "VOSTFR", "4K dispo"). */
    readonly qualities: readonly string[];
    /** « NOUVEAU » on the poster's top left. */
    readonly isNew: boolean;
    /** The year closing the name, after it on a list row (C61 2 B), or null. */
    readonly year: number | null;
    /**
     * A started series' place, in « NOUVEAU »'s spot (the old Series card,
     * `series.md`, T7b): the episode's code, or a translated word, with its
     * hint.
     */
    readonly seriesBadge: GridCardSeriesBadge | null;
    /** Under the poster until it paints, or in its place (the old avatar). */
    readonly initials: GridPosterInitials;
}

/** What the old Series card wrote top left, and its hint. */
export interface GridCardSeriesBadge {
    /** « S02E06 » as it is, or null when `labelKey` says it. */
    readonly text: string | null;
    /** « À SUIVRE », « EN COURS ». */
    readonly labelKey: string | null;
    readonly hintKey: string;
    readonly hintParams: { readonly code: string } | undefined;
}

/** The badges every card shares: one object each, read at every check. */
const WATCHED_BADGE = { text: null, labelKey: 'XTREAM.WATCHED' } as const;
const NEW_BADGE = {
    text: null,
    labelKey: 'WORKSPACE.DASHBOARD.NEW_TITLE_BADGE',
} as const;

/** What a card writes top left — « VU », a series' place, « NOUVEAU » —, or null. */
export function gridCardBadge(
    item: GridCardLabelSource,
    labels: GridCardLabels | null
): Pick<GridCardSeriesBadge, 'text' | 'labelKey'> | null {
    if (!labels) return null;
    if (item.watchState === 'watched') return WATCHED_BADGE;
    return labels.seriesBadge ?? (labels.isNew ? NEW_BADGE : null);
}

/**
 * A card's name (axe « label-content-name-mismatch », WCAG 2.5.3, 20 Nov
 * 2026): what it shows, in the order it holds it — the title first (the
 * language and the name under the poster; on a posters-only wall the full
 * title, the language after it), then the badge, the quality tags and the
 * rating. A voice user names a card by what is written on it, and a screen
 * reader user heard none of the rest.
 */
export function gridCardName(
    title: string,
    labels: GridCardLabels | null,
    badge: string | null,
    rating: string | undefined,
    postersOnly: boolean
): string {
    const language = labels?.language ?? null;
    const head = postersOnly
        ? title
        : [language, labels ? labels.name : title]
              .filter((part) => !!part)
              .join(' ');
    const shown = [
        postersOnly ? language : null,
        badge,
        ...(labels?.qualities ?? []),
        rating,
    ].filter((part): part is string => !!part);
    return shown.length ? `${head}, ${shown.join(', ')}` : head;
}

/**
 * A card's tooltip: the provider's full title, as before — but a card TMDB
 * renamed (« FR - Battle of Oslo (2025) » shown « La Bataille d'Oslo
 * (2025) ») says the name it shows first, the provider's after it: the
 * tooltip never names only a film the card does not (3B-INFOBULLE-NOM-MONTRE,
 * 4 Dec 2026).
 */
export function gridCardTooltip(
    title: string,
    labels: GridCardLabels | null
): string {
    return labels && cardTitleTranslation(title)
        ? `${labels.name} · ${title}`
        : title;
}

export interface GridCardLabelSource {
    readonly added?: unknown;
    readonly progress?: number;
    readonly watchState?: string;
    readonly seriesBadge?: PortalSeriesBadge | null;
    readonly offeredQuality?: string | null;
}

function seriesBadgeLabels(
    badge: PortalSeriesBadge | null | undefined
): GridCardSeriesBadge | null {
    if (!badge) return null;
    const hintParams = badge.code ? { code: badge.code } : undefined;
    if (badge.kind === 'episode' && badge.code) {
        return {
            text: badge.code,
            labelKey: null,
            hintKey: 'WORKSPACE.SERIES_BADGE.EPISODE_HINT',
            hintParams,
        };
    }
    if (badge.kind === 'next') {
        return {
            text: null,
            labelKey: 'WORKSPACE.SERIES_BADGE.NEXT',
            hintKey: badge.code
                ? 'WORKSPACE.SERIES_BADGE.NEXT_HINT'
                : 'WORKSPACE.SERIES_BADGE.NEXT_HINT_UNNUMBERED',
            hintParams,
        };
    }
    return {
        text: null,
        labelKey: 'WORKSPACE.SERIES_BADGE.STARTED',
        hintKey: 'WORKSPACE.SERIES_BADGE.STARTED_HINT',
        hintParams: undefined,
    };
}

/**
 * The old `MediaCard` (`notes/ecrans-ancien/films.md` § 3, § 6.2), adapted to
 * IPTVnator's grid item: the name and its language come from the rule the
 * home page writes them with (`titleDisplay`); a title is new for the two
 * weeks after the provider added it (`isNewTitle`, Hugo's C46), unless it was
 * already played — the old card dropped « NOUVEAU » for a watched title, the
 * home rows drop it for one in the history. With the account's `countries`
 * (D798, `createGridCardCountries`), a closing country stays only where it
 * tells two titles apart, in full; without, the name keeps it as written.
 * A title without a language prefix takes the one its category names, as
 * the old card did (`MediaCard.tsx:80`, `langueDuTitre`): « Dune » in
 * « EU | GERMANY SPORT » is framed « DE »; the prefix still comes first.
 * A title whose sheet was `opened` is no longer new (idée 22, C106 A: the
 * page reads it from `OpenedSheetsService`, per account).
 */
export function gridCardLabels(
    item: GridCardLabelSource,
    title: string,
    now: number,
    countries: TitleCountries | null = null,
    categoryName: string | null = null,
    opened = false
): GridCardLabels {
    const display = titleDisplay(title, countries);
    const played =
        item.watchState === 'watched' ||
        item.watchState === 'in-progress' ||
        (item.progress ?? 0) > 0;
    const { added, offeredQuality } = item;
    const qualities = withCategoryUltraHd(
        titleQualityTags(title),
        categoryName
    );
    return {
        name: display.cardName || title,
        language: display.language ?? categoryLanguageShown(categoryName),
        qualities: offeredQuality ? [...qualities, offeredQuality] : qualities,
        isNew:
            !played &&
            !opened &&
            !item.seriesBadge &&
            (typeof added === 'string' || typeof added === 'number') &&
            isNewTitle(added, now),
        year: display.year,
        seriesBadge: seriesBadgeLabels(item.seriesBadge),
        initials: gridPosterInitials(title),
    };
}

/** 4K or UHD as a word of its own in a category's name (« VOD - FRENCH 4K »). */
const CATEGORY_ULTRA_HD =
    /(?<![\p{L}\p{N}])(?:4k|uhd|2160p)(?![\p{L}\p{N}])|ᵁᴴᴰ|⁴ᴷ/iu;
const DEFINITIONS: ReadonlySet<string> = new Set(['4K', 'FHD', 'HD']);

/**
 * A title of a 4K category is 4K, its name saying it or not (Hugo, 27 Nov
 * 2026 at 12:52: « Faites le [badge] du 4K, faudrait vraiment le mettre.
 * C'est du 4K. Mais j'ai pas envie de voir chaque flux »): the category's
 * name only, no request to the provider. A definition the title writes
 * itself (« … FHD ») is the title's own, and stays. Direct's tiles and rows
 * read it too (`gridChannelTile`).
 */
export function withCategoryUltraHd(
    tags: readonly string[],
    categoryName: string | null
): readonly string[] {
    if (!categoryName || !CATEGORY_ULTRA_HD.test(categoryName)) return tags;
    return tags.some((tag) => DEFINITIONS.has(tag)) ? tags : ['4K', ...tags];
}

/** A grid card as its labels read it: its category too. */
export interface GridCardLabelItem extends GridCardLabelSource {
    readonly category_id?: number | string;
}

/**
 * Each card's labels, worked out once per item object: a new list (progress,
 * watch state) reads afresh, and so does a title that changed under the same
 * object (the translated « untitled » after a language switch), the account's
 * countries that changed (its list read, another language), another name
 * for its category (the page's `categoryNames`), a sheet just opened
 * (`isOpened`, idée 22), a French name TMDB just gave (C144 a,
 * `cardTitleTranslation`: a signal, so the card follows it), « FR » for a
 * title just heard in French (`isLabelledHeardFrench`, a signal too), or a
 * better picture just found at his provider (`offeredQuality`, read as the
 * poster is).
 */
export function createGridCardLabelReader<T extends GridCardLabelItem>(
    countries: () => TitleCountries | null,
    categoryNames: () => ReadonlyMap<string, string> | null,
    isOpened: (item: T) => boolean = () => false
): (item: T, title: string) => GridCardLabels {
    const cache = new WeakMap<
        object,
        {
            readonly title: string;
            readonly countries: TitleCountries | null;
            readonly categoryName: string | null;
            readonly opened: boolean;
            readonly french: string | null;
            readonly heard: boolean;
            readonly offered: string | null | undefined;
            readonly labels: GridCardLabels;
        }
    >();
    return (item, title) => {
        const shown = countries();
        const category = item.category_id;
        const categoryName =
            category == null
                ? null
                : (categoryNames()?.get(String(category)) ?? null);
        const opened = isOpened(item);
        const french = cardTitleTranslation(title);
        const heard = isLabelledHeardFrench(title);
        const offered = item.offeredQuality;
        const cached = cache.get(item);
        if (
            cached?.title === title &&
            cached.countries === shown &&
            cached.categoryName === categoryName &&
            cached.opened === opened &&
            cached.french === french &&
            cached.heard === heard &&
            cached.offered === offered
        )
            return cached.labels;
        const labels = gridCardLabels(
            item,
            title,
            Date.now(),
            shown,
            categoryName,
            opened
        );
        cache.set(item, {
            title,
            countries: shown,
            categoryName,
            opened,
            french,
            heard,
            offered,
            labels,
        });
        return labels;
    };
}

/** The tag's own colour class, as the old `.qTag.q-4k`, `.q-hdr`: « 4K dispo » has 4K's. */
export function gridCardQualityClass(tag: string): string {
    return `grid-card-tag--${tag.toLowerCase().split(' ')[0]}`;
}
