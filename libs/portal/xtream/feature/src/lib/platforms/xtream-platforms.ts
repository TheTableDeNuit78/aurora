import {
    computed,
    effect,
    inject,
    Signal,
    signal,
    untracked,
} from '@angular/core';
import type { PortalCatalogPlatforms } from '@iptvnator/portal/shared/util';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import {
    buildCatalogTitleIndex,
    lookupCatalogRows,
} from '../tmdb-similar.util';
import { type CatalogPlatform, LISTED_PLATFORMS } from './known-platforms';
import {
    type PlatformKind,
    type PlatformTitle,
    PlatformTitlesService,
} from './platform-titles.service';

/** One key per screen: `…movie`, `…tv`. */
export const CATALOG_PLATFORMS_STORAGE_PREFIX = 'aurora-catalog-platforms-';

/** The platforms that screen showed last; the usual before its first visit. */
function lastPlatforms(kind: PlatformKind): readonly CatalogPlatform[] {
    try {
        const saved: unknown = JSON.parse(
            localStorage.getItem(CATALOG_PLATFORMS_STORAGE_PREFIX + kind) ??
                'null'
        );
        if (Array.isArray(saved)) {
            return saved.filter(
                (own) => own?.key && own.label && own.ids?.length
            );
        }
    } catch {
        // A damaged list, or a storage that refuses: as on a first visit.
    }
    return LISTED_PLATFORMS;
}

function keepPlatforms(
    kind: PlatformKind,
    platforms: readonly CatalogPlatform[]
): void {
    try {
        localStorage.setItem(
            CATALOG_PLATFORMS_STORAGE_PREFIX + kind,
            JSON.stringify(platforms)
        );
    } catch {
        // A storage that refuses: the next visit waits for the answer.
    }
}

/** What the platforms need of the Xtream store. */
export interface XtreamPlatformsStore {
    readonly selectedContentType: Signal<string>;
    readonly vodStreams: Signal<readonly object[]>;
    readonly serialStreams: Signal<readonly object[]>;
    readonly visibleCount: Signal<number>;
    readonly selectItemsFromSelectedCategory: Signal<readonly object[]>;
    readonly platformFilter: Signal<PlatformFilter | null>;
    setPlatformFilter(filter: PlatformFilter | null): void;
}

interface PlatformFilter {
    readonly key: string;
    readonly ranks: ReadonlyMap<number, number>;
}

/** One platform being shown: what TMDB gave so far, and what is left. */
interface PlatformRun {
    readonly platform: CatalogPlatform;
    readonly kind: PlatformKind;
    readonly titles: readonly PlatformTitle[];
    readonly nextBatch: number;
    readonly more: boolean;
    readonly state: 'loading' | 'ready' | 'error';
}

/** A platform asked for before TMDB names them waits no longer. */
const LISTED_WITHIN_MS = 8000;

export interface XtreamPlatforms extends PortalCatalogPlatforms {
    /** The key of the platform chosen, or about to be. */
    readonly wanted: Signal<string | null>;
    /** Chooses it at once where the row offers it, else once TMDB names it. */
    chooseOnceListed(key: string): void;
    restore(): void;
}

/**
 * The catalogue's rows of these titles, each with its place in their order:
 * every copy of a title, by its French name, else by its original one.
 * `before`: the places of the `count` titles these come after.
 */
export function rankPlatformTitles(
    streams: readonly object[],
    titles: readonly PlatformTitle[],
    before?: { ranks: ReadonlyMap<number, number>; count: number }
): Map<number, number> {
    const index = buildCatalogTitleIndex(streams);
    const ranks = new Map(before?.ranks);
    titles.forEach(({ title, originalTitle, year }, at) => {
        const rank = (before?.count ?? 0) + at;
        const french = lookupCatalogRows(index, title, year);
        const rows =
            french.length > 0 || !originalTitle
                ? french
                : lookupCatalogRows(index, originalTitle, year);
        for (const id of rows) if (!ranks.has(id)) ranks.set(id, rank);
    });
    return ranks;
}

/**
 * Idea 65 (Hugo, 22 Dec 2026, #2548): Films and Series by platform. The page
 * keeps the titles TMDB says a platform has in France and the provider has
 * too, the most popular first. TMDB is asked a hundred titles at a time, and
 * again only while the list on show ends before its window: scrolling, a
 * category or a search bring what is missing, and nothing has a ceiling.
 * Called in the facade's injection context.
 */
export function createXtreamPlatforms(
    store: XtreamPlatformsStore
): XtreamPlatforms {
    const source = inject(PlatformTitlesService);
    const logger = createLogger('XtreamPlatforms');
    const kind = computed<PlatformKind | null>(() => {
        const type = store.selectedContentType();
        return type === 'vod' ? 'movie' : type === 'series' ? 'tv' : null;
    });
    const lists = signal<Partial<Record<PlatformKind, CatalogPlatform[]>>>({});
    /**
     * Those of the last visit until TMDB answers, the usual on the first: the
     * row stands with the page. Come after the cards, it pushed them 48 px
     * down (23 Dec 2026).
     */
    const offered = computed<readonly CatalogPlatform[]>(() => {
        const of = kind();
        if (!of || !source.available()) return [];
        return lists()[of] ?? lastPlatforms(of);
    });
    const run = signal<PlatformRun | null>(null);
    /** Asked for before the platforms are known. */
    const awaited = signal<{ kind: PlatformKind | null; key: string } | null>(
        null
    );
    /** The run on show: the store drops its filter when the tab changes. */
    const shown = computed(() => {
        const current = run();
        return current &&
            current.kind === kind() &&
            current.platform.key === store.platformFilter()?.key
            ? current
            : null;
    });
    const empty = computed(
        () => store.selectItemsFromSelectedCategory().length === 0
    );
    const streamsOf = (of: PlatformKind) =>
        of === 'movie' ? store.vodStreams() : store.serialStreams();

    const ask = async (from: PlatformRun): Promise<void> => {
        const asked: PlatformRun = { ...from, state: 'loading' };
        run.set(asked);
        try {
            const { titles, more } = await source.titles(
                asked.kind,
                asked.platform,
                asked.nextBatch
            );
            // Another platform chosen meanwhile, or none.
            if (run() !== asked || shown() !== asked) return;
            const next: PlatformRun = {
                ...asked,
                titles: [...asked.titles, ...titles],
                nextBatch: asked.nextBatch + 1,
                more,
                state: 'ready',
            };
            // Only these are matched: the others have their place already.
            store.setPlatformFilter({
                key: asked.platform.key,
                ranks: rankPlatformTitles(streamsOf(asked.kind), titles, {
                    ranks: store.platformFilter()?.ranks ?? new Map(),
                    count: asked.titles.length,
                }),
            });
            run.set(next);
        } catch (error) {
            logger.warn('TMDB gave no title of the platform', error);
            if (run() === asked) run.set({ ...asked, state: 'error' });
        }
    };

    // The account's titles changed (an import, a refresh): matched again.
    effect(() => {
        const of = kind();
        if (!of) return;
        const streams = streamsOf(of);
        untracked(() => {
            const current = shown();
            if (!current?.titles.length) return;
            store.setPlatformFilter({
                key: current.platform.key,
                ranks: rankPlatformTitles(streams, current.titles),
            });
        });
    });
    // The list ends before its window, and TMDB has more: the next hundred.
    effect(() => {
        const current = shown();
        if (
            current?.state === 'ready' &&
            current.more &&
            store.selectItemsFromSelectedCategory().length <=
                store.visibleCount()
        ) {
            untracked(() => void ask(current));
        }
    });
    // The platforms of the screen shown, asked once each.
    effect(() => {
        const of = kind();
        if (!of || !source.available() || untracked(lists)[of]) return;
        source.platforms(of).then(
            (platforms) => {
                lists.update((known) => ({ ...known, [of]: platforms }));
                keepPlatforms(of, platforms);
            },
            (error) => {
                logger.warn('TMDB gave no platform', error);
                awaited.set(null);
            }
        );
    });

    const offeredOf = (key: string | null) =>
        offered().find((own) => own.key === key);
    const choose = (key: string | null): void => {
        awaited.set(null);
        const of = kind();
        const platform = offeredOf(key);
        if (!of || !platform) {
            run.set(null);
            store.setPlatformFilter(null);
            return;
        }
        if (shown()?.platform.key === key) return;
        store.setPlatformFilter({ key: platform.key, ranks: new Map() });
        void ask({
            platform,
            kind: of,
            titles: [],
            nextBatch: 0,
            more: false,
            state: 'loading',
        });
    };
    effect(() => {
        const wish = awaited();
        if (!wish) return;
        const of = kind();
        // On another screen since: it was not asked for there.
        const isHere = of !== null && of === wish.kind;
        // Those of the last visit do not name it: TMDB may.
        if (isHere && !lists()[of] && !offeredOf(wish.key)) return;
        untracked(() => choose(isHere ? wish.key : null));
    });

    return {
        options: offered,
        chosen: computed(() => shown()?.platform ?? null),
        choose,
        wanted: computed(() => awaited()?.key ?? shown()?.platform.key ?? null),
        chooseOnceListed(key: string): void {
            const wish = { kind: kind(), key };
            awaited.set(wish);
            // No way out of it shows until then: a slow network must not hold
            // the whole list back.
            setTimeout(
                () => awaited.update((now) => (now === wish ? null : now)),
                LISTED_WITHIN_MS
            );
        },
        searching: computed(
            () =>
                (awaited() !== null && source.available()) ||
                (shown()?.state === 'loading' && empty())
        ),
        appending: computed(() => shown()?.state === 'loading' && !empty()),
        failed: computed(() => shown()?.state === 'error' && empty()),
        appendFailed: computed(() => shown()?.state === 'error' && !empty()),
        more: computed(() => {
            const current = shown();
            return !!current && (current.more || current.state !== 'ready');
        }),
        retry(): void {
            const current = shown();
            if (current?.state === 'error') void ask(current);
        },
        /** A filter the store kept from a page gone, its titles with it. */
        restore(): void {
            if (store.platformFilter() && !shown()) {
                store.setPlatformFilter(null);
            }
        },
    };
}
