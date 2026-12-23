import {
    Injectable,
    Signal,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { PORTAL_SHEET_PREFETCH } from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    CrossPortalSimilarItem,
    CrossPortalSimilarService,
    TmdbCollectionService,
    trackCrossPortalSimilar,
} from '@iptvnator/services';
import {
    normalizeTitleKeys,
    XtreamVodInfo,
} from '@iptvnator/shared/interfaces';
import type { TmdbCollection } from '@iptvnator/shared/tmdb';
import type { SimilarRailItem } from '@iptvnator/ui/components';
import { injectShownRecommendations } from '../shown-recommendations.util';
import {
    SimilarCatalogItem,
    matchRecommendationsToCatalog,
} from '../tmdb-similar.util';
import type { SimilarLeaveOut } from './vod-details-similar.service';

/** The old row showed fourteen films at most (RelatedRow.tsx:77). */
const SAGA_LIMIT = 14;

/** « - Saga », « – Collection », « : saga »: the word set apart at the end. */
const CLOSING_SAGA_WORD = /(?:\s+[-–—]|\s*:)\s*(?:saga|collection)$/iu;

/**
 * The saga's name as the row's title writes it. TMDB's French names close on
 * their own « - Saga » (« Star Wars - Saga », « Pagnol - Souvenirs d'enfance -
 * Saga »), and the title already says « Saga — »: seen twice in the exe on
 * 23 Nov 2026, as the old sheet wrote it too (MovieDetailPage.tsx:644). The
 * word leaves when a dash or a colon sets it apart, « Collection » alike for
 * the English title; a name of its own (« Harbor Saga »), or one that is only
 * the word, stays whole. `null`: no name.
 */
export function sagaNameShown(name: string | null | undefined): string | null {
    const whole = name?.trim();
    if (!whole) return null;
    return whole.replace(CLOSING_SAGA_WORD, '').trim() || whole;
}

/**
 * Idea 20 (CHOISIES.md:94): « Saga — Star Wars » on a film's sheet, above
 * « Similaires », as the old sheet had it (MovieDetailPage.tsx:643-650): the
 * other films of its TMDB collection, in the order they came out, only those
 * a catalog has — this playlist's, then the other accounts' (Electron), as
 * the « Similaires » rail finds them (RelatedRow.tsx:14,77,115). No saga, or
 * none of it in a catalog: no rail.
 *
 * Component-provided, like VodDetailsSimilarService: a saga belongs to the
 * open film and dies with its page.
 */
@Injectable()
export class VodDetailsSagaService {
    private readonly xtreamStore = inject(XtreamStore);
    private readonly collections = inject(TmdbCollectionService);
    private readonly crossPortalSimilar = inject(CrossPortalSimilarService);
    private readonly sheetPrefetch = inject(PORTAL_SHEET_PREFETCH, {
        optional: true,
    });

    private vodInfo: Signal<XtreamVodInfo | null> = signal(null);
    private routeContentId: Signal<number> = signal(NaN);
    private openLocal: (item: SimilarCatalogItem) => void = () => undefined;
    private openInPortals: (item: CrossPortalSimilarItem) => void = () =>
        undefined;

    /**
     * Ids, not the info object: the sheet's info is replaced on every
     * enrichment and progress write, and the saga must not load again.
     */
    private readonly collectionId = computed(
        () => this.vodInfo()?.tmdb_collection?.id ?? null
    );
    private readonly ownTmdbId = computed(
        () => Number(this.vodInfo()?.tmdb_id) || null
    );
    private readonly collection = signal<TmdbCollection | null>(null);

    constructor() {
        let latest = 0;
        effect(() => {
            const id = this.collectionId();
            const token = ++latest;
            untracked(() => {
                this.collection.set(null);
                if (id === null) return;
                const name = this.vodInfo()?.tmdb_collection?.name;
                void this.collections
                    .getCollection({ id, name })
                    .then((collection) => {
                        if (token === latest) this.collection.set(collection);
                    });
            });
        });
    }

    bind(bindings: {
        vodInfo: Signal<XtreamVodInfo | null>;
        routeContentId: Signal<number>;
        openSimilar: (item: SimilarCatalogItem) => void;
        openSimilarInPortals: (item: CrossPortalSimilarItem) => void;
    }): void {
        this.vodInfo = bindings.vodInfo;
        this.routeContentId = bindings.routeContentId;
        this.openLocal = bindings.openSimilar;
        this.openInPortals = bindings.openSimilarInPortals;
    }

    /**
     * The saga's films, the open one taken out by its TMDB id, and those
     * hidden by hand (3R-SIMILAIRES-TITRE-MASQUE-F3).
     */
    private readonly parts = injectShownRecommendations('vod', () => {
        const ownId = this.ownTmdbId();
        return this.collection()?.parts.filter((part) => part.tmdbId !== ownId);
    });

    private readonly scopedVodStreams = computed(() => {
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        return playlistId &&
            this.xtreamStore.vodStreamsPlaylistId() === playlistId
            ? this.xtreamStore.vodStreams()
            : [];
    });

    private readonly local = computed(() =>
        matchRecommendationsToCatalog(this.parts(), this.scopedVodStreams(), {
            excludeId: this.routeContentId(),
            limit: SAGA_LIMIT,
        })
    );

    private readonly crossPortalItems = trackCrossPortalSimilar(
        this.crossPortalSimilar,
        () => ({
            recommendations: this.parts(),
            type: 'movie',
            excludePlaylistId: this.xtreamStore.currentPlaylist()?.id,
        })
    );

    /** Deduplicated as « Similaires » does: one card per title. */
    private readonly inPortals = computed(() => {
        const localTitles = new Set(
            this.local().map((item) => normalizeTitleKeys(item.title).exact)
        );
        return this.crossPortalSimilar
            .visible(this.crossPortalItems())
            .filter(
                (item) => !localTitles.has(normalizeTitleKeys(item.title).exact)
            );
    });

    /**
     * The saga's name for « Saga — {{name}} », translated by the template so
     * it follows a language change; `null` reads « Même saga ».
     */
    readonly name = computed(() => this.collection()?.name ?? null);

    /** The name the row's title writes: without TMDB's closing « - Saga ». */
    readonly shownName = computed(() => sagaNameShown(this.name()));

    /** This playlist's films first, then the other accounts', fourteen at most. */
    readonly railItems = computed<SimilarRailItem[]>(() =>
        [
            ...this.local().map((item) => ({
                key: `c${item.id}`,
                title: item.title,
                posterUrl: item.posterUrl,
                year: item.year,
            })),
            ...this.inPortals().map((item) => ({
                key: `x${item.match.playlistId}-${item.match.xtreamId}`,
                title: item.title,
                posterUrl: item.posterUrl,
                year: item.year,
                tooltip: `${item.title} — ${item.match.playlistName}`,
            })),
        ].slice(0, SAGA_LIMIT)
    );

    /**
     * S2-16: what this row shows, for « Similaires » to leave out — TMDB
     * recommends a saga's own films (seen on 23 Nov 2026 in the exe). A film
     * cut by the fourteen stays there.
     */
    readonly shownInRow = computed<SimilarLeaveOut>(() => {
        const local = this.local();
        return {
            catalogIds: new Set(local.map((item) => item.id)),
            keys: new Set(this.railItems().map((item) => item.key)),
            titles: new Set(
                local.map((item) => normalizeTitleKeys(item.title).exact)
            ),
        };
    });

    open(item: SimilarRailItem): void {
        const local = this.localFor(item);
        if (local) {
            this.openLocal(local);
            return;
        }
        const inPortal = this.inPortals().find(
            (candidate) =>
                `x${candidate.match.playlistId}-${candidate.match.xtreamId}` ===
                item.key
        );
        if (inPortal) this.openInPortals(inPortal);
    }

    /**
     * C145 d2: the sheet of a saga film rested on (`urgent` once pressed),
     * asked ahead when this playlist opens it in its own sheet; a film of
     * another account asks nothing.
     */
    prefetch(item: SimilarRailItem, urgent: boolean): void {
        const local = this.localFor(item);
        if (local) {
            this.sheetPrefetch?.prefetch(
                { kind: 'vod', id: local.id, categoryId: local.categoryId },
                urgent
            );
        }
    }

    private localFor(item: SimilarRailItem): SimilarCatalogItem | undefined {
        return this.local().find(
            (candidate) => `c${candidate.id}` === item.key
        );
    }
}
