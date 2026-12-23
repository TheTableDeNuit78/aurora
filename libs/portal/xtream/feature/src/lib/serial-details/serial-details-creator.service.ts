import {
    DestroyRef,
    Injectable,
    Signal,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { PORTAL_SHEET_PREFETCH } from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    CrossPortalSimilarItem,
    CrossPortalSimilarService,
    TmdbEnrichmentService,
    trackCrossPortalSimilar,
} from '@iptvnator/services';
import {
    normalizeTitleKeys,
    TmdbEnrichedCastMember,
    TmdbRecommendation,
} from '@iptvnator/shared/interfaces';
import {
    mapPersonFilmography,
    type TmdbPersonDetails,
} from '@iptvnator/shared/tmdb';
import type { SimilarRailItem } from '@iptvnator/ui/components';
import { injectShownCredits } from '../shown-recommendations.util';
import {
    SimilarCatalogItem,
    matchRecommendationsToCatalog,
} from '../tmdb-similar.util';
import type { SimilarLeaveOut } from '../vod-details/vod-details-similar.service';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';

/** Fourteen cards at most, as the film's saga row (RelatedRow.tsx:77). */
const CREATOR_LIMIT = 14;
/** One TMDB request per creator: the first two are enough for a row. */
const MAX_CREATORS = 2;

type CreatorKind = 'series' | 'movie';

interface Creator {
    readonly id: number;
    readonly name: string;
}

interface CreatorPerson {
    readonly name: string;
    readonly person: TmdbPersonDetails;
}

/** A title of a creator; `owners`: the places in `people` that have it. */
interface CreatorCredit extends TmdbRecommendation {
    readonly owners: readonly number[];
}

interface CreatorCard {
    readonly kind: CreatorKind;
    readonly rail: SimilarRailItem;
    readonly owners: readonly number[];
    readonly local?: SimilarCatalogItem;
    readonly inPortal?: CrossPortalSimilarItem;
}

/** The row's title: one name, or two when both creators have cards. */
export interface CreatorRowTitle {
    readonly key: 'XTREAM.SAME_CREATOR' | 'XTREAM.SAME_CREATORS';
    readonly params: Readonly<Record<string, string>>;
}

/** The first two creators TMDB names with a person id, each once. */
export function pickCreators(
    members: readonly TmdbEnrichedCastMember[] | null | undefined
): Creator[] {
    const creators: Creator[] = [];
    for (const member of members ?? []) {
        const id = Number(member?.tmdbPersonId);
        const name = member?.name?.trim();
        if (
            !Number.isInteger(id) ||
            id <= 0 ||
            !name ||
            creators.some((creator) => creator.id === id)
        ) {
            continue;
        }
        creators.push({ id, name });
        if (creators.length === MAX_CREATORS) break;
    }
    return creators;
}

function sameCreators(a: Creator[], b: Creator[]): boolean {
    return (
        a.length === b.length &&
        a.every(
            (creator, index) =>
                creator.id === b[index].id && creator.name === b[index].name
        )
    );
}

/**
 * 3B-SAGA-TITRE-ORIGINAL: TMDB's original title, kept only when its key
 * differs from the translated one's — « El Camino: A Breaking Bad Movie »,
 * which a catalog writes « EN - El Camino: A Breaking Bad Movie », for « El
 * Camino : Un film Breaking Bad ». An equal key finds no other stream, so
 * the recommendation stays as it was; an empty key is never kept.
 */
function distinctOriginalTitle(
    title: string,
    originalTitle: string | undefined
): { originalTitle?: string } {
    if (!originalTitle) return {};
    const key = normalizeTitleKeys(originalTitle).exact;
    return key && key !== normalizeTitleKeys(title).exact
        ? { originalTitle }
        : {};
}

/**
 * A person's shows where TMDB writes « Creator », or films where it writes
 * « Director », newest first: the actor sheet's mapping, fed only those
 * credits — its merge keeps an acting role over a crew job, and a creator
 * who also plays in the show would lose it there.
 */
export function creatorCredits(
    person: TmdbPersonDetails,
    kind: CreatorKind
): TmdbRecommendation[] {
    const mediaType = kind === 'series' ? 'tv' : 'movie';
    const job = kind === 'series' ? 'Creator' : 'Director';
    const crew = (person.combined_credits?.crew ?? []).filter(
        (credit) => credit.media_type === mediaType && credit.job === job
    );
    return mapPersonFilmography(
        { ...person, combined_credits: { cast: [], crew } },
        Number.POSITIVE_INFINITY
    ).map((credit) => ({
        tmdbId: credit.tmdbId,
        title: credit.title,
        year: credit.year,
        posterUrl: credit.posterUrl,
        ...distinctOriginalTitle(credit.title, credit.originalTitle),
    }));
}

function collect(
    into: Map<number, CreatorCredit>,
    credits: readonly TmdbRecommendation[],
    owner: number,
    leaveOutTmdbId: number | null
): void {
    for (const credit of credits) {
        if (credit.tmdbId === leaveOutTmdbId) continue;
        const known = into.get(credit.tmdbId);
        into.set(
            credit.tmdbId,
            known
                ? { ...known, owners: [...known.owners, owner] }
                : { ...credit, owners: [owner] }
        );
    }
}

/**
 * Who has the title a card shows; the first creator when none is found. The
 * translated title first, on every credit, as the catalog matches; then
 * TMDB's original one, which a stream such as « EN - El Camino: A Breaking
 * Bad Movie » carries. A credit found by its translated title keeps the card:
 * another one with that original title adds no name to the row.
 */
export function ownersOf(
    credits: readonly CreatorCredit[],
    title: string
): readonly number[] {
    // The stream's two keys, as the catalog tries them: whole, then without
    // its trailing year (« Pluribus 2025 », 3B-SAGA-OWNERS-BASE)
    const { exact, base } = normalizeTitleKeys(title);
    const keys = base !== exact ? [exact, base] : [exact];
    const titleKey = (credit: CreatorCredit) =>
        normalizeTitleKeys(credit.title).exact;
    const originalKey = (credit: CreatorCredit) =>
        credit.originalTitle
            ? normalizeTitleKeys(credit.originalTitle).exact
            : '';
    for (const keyOf of [titleKey, originalKey]) {
        for (const key of keys) {
            const owner = key
                ? credits.find((credit) => keyOf(credit) === key)
                : undefined;
            if (owner) return owner.owners;
        }
    }
    return [0];
}

const portalKey = (item: CrossPortalSimilarItem): string =>
    `x${item.match.playlistId}-${item.match.xtreamId}`;

/**
 * 3B-SAGA-SERIES (Hugo, 29 Nov 2026 at 01:48: « J'espère qu'il y a un lien
 * avec le film ou la série que je regarde et pas des titres au pif »): TMDB
 * has no saga for a show, so the link is the person who made it. « Du même
 * créateur — Vince Gilligan » above « Séries similaires »: the creator's
 * other shows first, then the films they directed — the film's saga row only
 * looks for films — only those a catalog has: this playlist's, then the
 * other accounts' (Electron). No creator, no answer from TMDB, or nothing in
 * a catalog: no rail, no error.
 *
 * Component-provided, like VodDetailsSagaService: the row belongs to the
 * open show and dies with its page.
 */
@Injectable()
export class SerialDetailsCreatorService {
    private readonly xtreamStore = inject(XtreamStore);
    private readonly tmdb = inject(TmdbEnrichmentService);
    private readonly crossPortalSimilar = inject(CrossPortalSimilarService);
    private readonly router = inject(Router);
    private readonly sheetPrefetch = inject(PORTAL_SHEET_PREFETCH, {
        optional: true,
    });

    private selectedItem: Signal<XtreamSerieDetailsView | null> = signal(null);

    /**
     * Ids and names, not the sheet: its info is replaced on every enrichment
     * and progress write, and the people must not load again.
     */
    private readonly creators = computed(
        () => pickCreators(this.selectedItem()?.info?.tmdb_directors),
        { equal: sameCreators }
    );
    private readonly ownTmdbId = computed(
        () => Number(this.selectedItem()?.info?.tmdb_id) || null
    );
    private readonly people = signal<CreatorPerson[]>([]);

    /**
     * One request per person for the page's life — the next show of the
     * same creator asks nothing; TMDB's own cache keeps them 30 days.
     */
    private readonly lookups = new Map<
        number,
        Promise<TmdbPersonDetails | null>
    >();

    constructor() {
        let latest = 0;
        // The page closed: an answer still on its way writes nothing.
        inject(DestroyRef).onDestroy(() => (latest += 1));
        effect(() => {
            const creators = this.creators();
            const token = ++latest;
            untracked(() => {
                this.people.set([]);
                if (!creators.length) return;
                void Promise.all(
                    creators.map((creator) => this.lookUp(creator.id))
                ).then((persons) => {
                    if (token !== latest) return;
                    const found: CreatorPerson[] = [];
                    persons.forEach((person, index) => {
                        if (person) {
                            found.push({ name: creators[index].name, person });
                        }
                    });
                    this.people.set(found);
                });
            });
        });
    }

    /**
     * Returns what the row shows, for « Séries similaires » to leave out:
     * the component binds both in one place.
     */
    bind(bindings: {
        selectedItem: Signal<XtreamSerieDetailsView | null>;
    }): Signal<SimilarLeaveOut> {
        this.selectedItem = bindings.selectedItem;
        return this.shownInRow;
    }

    private lookUp(id: number): Promise<TmdbPersonDetails | null> {
        let lookup = this.lookups.get(id);
        if (!lookup) {
            // No key, TMDB off, an unknown person or a network error: null.
            lookup = Promise.resolve()
                .then(() => this.tmdb.getPersonDetails(id))
                .catch(() => null);
            this.lookups.set(id, lookup);
        }
        return lookup;
    }

    /**
     * Each title once, the open show left out by its TMDB id, and those
     * hidden by hand (3R-SIMILAIRES-TITRE-MASQUE-F3).
     */
    private readonly credits = injectShownCredits(() => {
        const series = new Map<number, CreatorCredit>();
        const films = new Map<number, CreatorCredit>();
        const ownId = this.ownTmdbId();
        this.people().forEach(({ person }, owner) => {
            collect(series, creatorCredits(person, 'series'), owner, ownId);
            collect(films, creatorCredits(person, 'movie'), owner, null);
        });
        return { series: [...series.values()], films: [...films.values()] };
    });

    /**
     * This playlist's matches, its catalogs read only when it has titles to
     * look for, and only when they belong to the playlist on screen.
     */
    private readonly local = computed(() => {
        const { series, films } = this.credits();
        const store = this.xtreamStore;
        const playlistId = store.currentPlaylist()?.id;
        const scoped = (owner: () => string | null | undefined) =>
            !!playlistId && owner() === playlistId;
        return {
            series:
                series.length && scoped(() => store.serialStreamsPlaylistId())
                    ? matchRecommendationsToCatalog(
                          series,
                          store.serialStreams(),
                          {
                              excludeId: Number(this.selectedItem()?.series_id),
                              limit: CREATOR_LIMIT,
                          }
                      )
                    : [],
            films:
                films.length && scoped(() => store.vodStreamsPlaylistId())
                    ? matchRecommendationsToCatalog(films, store.vodStreams(), {
                          limit: CREATOR_LIMIT,
                      })
                    : [],
        };
    });

    private readonly seriesInPortals = trackCrossPortalSimilar(
        this.crossPortalSimilar,
        () => ({
            recommendations: this.credits().series,
            type: 'series',
            excludePlaylistId: this.xtreamStore.currentPlaylist()?.id,
        })
    );

    private readonly filmsInPortals = trackCrossPortalSimilar(
        this.crossPortalSimilar,
        () => ({
            recommendations: this.credits().films,
            type: 'movie',
            excludePlaylistId: this.xtreamStore.currentPlaylist()?.id,
        })
    );

    /**
     * Shows first, then films; in each, this playlist's before the other
     * accounts', one card per title, fourteen at most.
     */
    private readonly cards = computed((): CreatorCard[] => {
        const credits = this.credits();
        const local = this.local();
        const cards: CreatorCard[] = [];
        const kinds: [
            CreatorKind,
            SimilarCatalogItem[],
            readonly CreatorCredit[],
        ][] = [
            ['series', local.series, credits.series],
            ['movie', local.films, credits.films],
        ];
        for (const [kind, matched, kindCredits] of kinds) {
            const titles = new Set(
                matched.map((item) => normalizeTitleKeys(item.title).exact)
            );
            for (const item of matched) {
                cards.push({
                    kind,
                    local: item,
                    owners: ownersOf(kindCredits, item.title),
                    rail: {
                        key: `c${kind === 'series' ? 's' : 'm'}${item.id}`,
                        title: item.title,
                        posterUrl: item.posterUrl,
                        year: item.year,
                    },
                });
            }
            const elsewhere =
                kind === 'series'
                    ? this.seriesInPortals()
                    : this.filmsInPortals();
            for (const item of this.crossPortalSimilar.visible(elsewhere)) {
                const title = normalizeTitleKeys(item.title).exact;
                if (titles.has(title)) continue;
                titles.add(title);
                cards.push({
                    kind,
                    inPortal: item,
                    owners: ownersOf(kindCredits, item.title),
                    rail: {
                        key: `${kind === 'series' ? 's' : 'm'}${portalKey(item)}`,
                        title: item.title,
                        posterUrl: item.posterUrl,
                        year: item.year,
                        tooltip: `${item.title} — ${item.match.playlistName}`,
                    },
                });
            }
        }
        return cards.slice(0, CREATOR_LIMIT);
    });

    readonly railItems = computed<SimilarRailItem[]>(() =>
        this.cards().map((card) => card.rail)
    );

    /** The creators whose titles are on the row, in TMDB's order. */
    readonly shownNames = computed<string[]>(() => {
        const owners = new Set<number>();
        for (const card of this.cards()) {
            card.owners.forEach((owner) => owners.add(owner));
        }
        return this.people()
            .filter((_, index) => owners.has(index))
            .map((person) => person.name);
    });

    /**
     * « Du même créateur — A », or « Des mêmes créateurs — A et B » when both
     * have cards: translated by the template, so it follows the language.
     */
    readonly title = computed((): CreatorRowTitle => {
        const [first, second] = this.shownNames();
        if (second) {
            return { key: 'XTREAM.SAME_CREATORS', params: { first, second } };
        }
        return { key: 'XTREAM.SAME_CREATOR', params: { name: first ?? '' } };
    });

    /**
     * What this row shows, for « Séries similaires » to leave out: only its
     * shows — a film's catalog id lives in another list. A show cut by the
     * fourteen stays there, as with the film's saga.
     */
    readonly shownInRow = computed<SimilarLeaveOut>(() => {
        const series = this.local().series;
        const shownElsewhere = this.cards()
            .filter((card) => card.kind === 'series' && card.inPortal)
            .map((card) => portalKey(card.inPortal as CrossPortalSimilarItem));
        return {
            catalogIds: new Set(series.map((item) => item.id)),
            keys: new Set(shownElsewhere),
            titles: new Set(
                series.map((item) => normalizeTitleKeys(item.title).exact)
            ),
        };
    });

    open(item: SimilarRailItem): void {
        const card = this.cards().find(
            (candidate) => candidate.rail.key === item.key
        );
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        if (card?.local && playlistId) {
            void this.router.navigate([
                '/workspace/xtreams',
                playlistId,
                card.kind === 'series' ? 'series' : 'vod',
                card.local.categoryId,
                String(card.local.id),
            ]);
        } else if (card?.inPortal) {
            void this.router.navigate(
                this.crossPortalSimilar.buildLink(card.inPortal)
            );
        }
    }

    /**
     * C145 d2: the sheet of a card rested on (`urgent` once pressed), asked
     * ahead when this playlist opens it in its own sheet.
     */
    prefetch(item: SimilarRailItem, urgent: boolean): void {
        const card = this.cards().find(
            (candidate) => candidate.rail.key === item.key && candidate.local
        );
        if (card?.local) {
            this.sheetPrefetch?.prefetch(
                {
                    kind: card.kind === 'series' ? 'series' : 'vod',
                    id: card.local.id,
                    categoryId: card.local.categoryId,
                },
                urgent
            );
        }
    }
}
