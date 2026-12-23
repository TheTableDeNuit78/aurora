import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    ActorFilmographyCredit,
    ActorProfile,
    CatalogTitleMatchService,
    DownloadsService,
    TmdbEnrichmentService,
    groupTitleMatchesByKey,
    mapPersonFilmography,
    mapPersonProfile,
    matchQueryTitles,
    onContentLanguageChange,
    pickTitleMatch,
    titleAliases,
} from '@iptvnator/services';
import { CatalogTitleMatch, isNewTitle } from '@iptvnator/shared/interfaces';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import {
    createLatestRequestGuard,
    OpenedSheetsService,
    type OpenedSheetKind,
    PORTAL_SHEET_PREFETCH,
    type PortalSheetTarget,
    withPlayOnArrival,
    workspacePortalCommands,
} from '@iptvnator/portal/shared/util';
import {
    ACTOR_ORIGIN_PARAM,
    ActorViewComponent,
    ActorViewItem,
    ActorViewScope,
    parseActorOrigin,
    sortByFame,
} from '@iptvnator/ui/shared-portals';
import {
    buildCatalogTitleIndex,
    lookupCatalogTitle,
} from '../tmdb-similar.util';

/** Where a title's sheet is: this account, or another one that has it. */
type TitleSheet = PortalSheetTarget & { readonly playlistId: string };

/**
 * What a card says of where the viewer is with a title (A4), and when a
 * film was last played, for « Reprendre » (A2b).
 */
type TitleState = Pick<
    ActorViewItem,
    'progress' | 'watched' | 'isNew' | 'onDisk' | 'playedAt'
>;

/**
 * When a position was saved, in ms: ISO in the browser, SQLite's
 * `CURRENT_TIMESTAMP` (« 2026-11-20 09:30:00 », UTC) on the desktop.
 */
function savedAtMs(updatedAt: string | undefined): number {
    if (!updatedAt) return Number.NaN;
    return Date.parse(
        /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(updatedAt)
            ? `${updatedAt.replace(' ', 'T')}Z`
            : updatedAt
    );
}

/**
 * The provider's `added` of each title, by the id the catalog index gives
 * (`xtream_id`, `stream_id`, `series_id`, `id`): « Nouveau » is the Films
 * grid's rule (`isNewTitle`, two weeks).
 */
function addedById(streams: readonly object[]): Map<number, string | number> {
    const added = new Map<number, string | number>();
    for (const stream of streams) {
        const row = stream as Record<string, unknown>;
        const id = Number(
            row['xtream_id'] ??
                row['stream_id'] ??
                row['series_id'] ??
                row['id']
        );
        const value = row['added'];
        if (
            Number.isInteger(id) &&
            id > 0 &&
            !added.has(id) &&
            (typeof value === 'string' || typeof value === 'number')
        ) {
            added.set(id, value);
        }
    }
    return added;
}

/**
 * Actor page inside an Xtream portal: TMDB person + full filmography.
 * Scope "This portal" matches against the loaded catalog; "All portals"
 * (Electron only) matches against every imported Xtream playlist via the
 * DB worker. Matched titles navigate straight to their detail view, the
 * rest open the current portal's search prefilled.
 */
@Component({
    template: `<app-actor-view
        [profile]="profile()"
        [items]="items()"
        [isLoading]="isLoading()"
        [isMatching]="isMatchingGlobal()"
        [showAvailabilityFilter]="true"
        [showScopeToggle]="showScopeToggle"
        [scope]="scope()"
        [origin]="origin()"
        (scopeChanged)="onScopeChanged($event)"
        (itemClicked)="openItem($event)"
        (itemPrefetch)="prefetchItem($event.item, $event.urgent)"
        (playClicked)="playItem($event)"
        (backClicked)="goBack()"
    />`,
    styles: [':host { display: block; height: 100%; min-height: 0; }'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ActorViewComponent],
})
export class XtreamActorRouteComponent {
    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    private readonly backNavigation = inject(WorkspaceBackNavigationService);
    private readonly xtreamStore = inject(XtreamStore);
    private readonly tmdbEnrichment = inject(TmdbEnrichmentService);
    private readonly titleMatch = inject(CatalogTitleMatchService);
    private readonly downloads = inject(DownloadsService);
    private readonly openedSheets = inject(OpenedSheetsService);
    private readonly sheetPrefetch = inject(PORTAL_SHEET_PREFETCH, {
        optional: true,
    });

    private readonly routeParams = toSignal(this.route.params, {
        initialValue: this.route.snapshot.params,
    });
    private readonly personId = computed(() =>
        Number(this.routeParams()['personId'])
    );
    private readonly queryParams = toSignal(this.route.queryParams, {
        initialValue: this.route.snapshot.queryParams,
    });
    /**
     * The sheet the viewer came from (A5, `?from=movie-550`): its backdrop
     * behind the page, the role, « D'où tu viens » on its card.
     */
    readonly origin = computed(() =>
        parseActorOrigin(this.queryParams()?.[ACTOR_ORIGIN_PARAM])
    );

    readonly profile = signal<ActorProfile | null>(null);
    private readonly filmography = signal<ActorFilmographyCredit[]>([]);
    readonly isLoading = signal(true);

    readonly showScopeToggle = this.titleMatch.isAvailable;
    readonly scope = signal<ActorViewScope>('portal');
    readonly isMatchingGlobal = signal(false);
    private readonly globalMatches = signal<CatalogTitleMatch[] | null>(null);
    private readonly matchRequest = createLatestRequestGuard();

    private readonly vodIndex = computed(() =>
        buildCatalogTitleIndex(this.xtreamStore.vodStreams())
    );
    private readonly serialIndex = computed(() =>
        buildCatalogTitleIndex(this.xtreamStore.serialStreams())
    );
    private readonly globalIndex = computed(() =>
        groupTitleMatchesByKey(this.globalMatches() ?? [])
    );
    private readonly vodAdded = computed(() =>
        addedById(this.xtreamStore.vodStreams())
    );
    private readonly serialAdded = computed(() =>
        addedById(this.xtreamStore.serialStreams())
    );
    /** The open account, by id: a refreshed playlist object is the same. */
    private readonly playlistId = computed(
        () => this.xtreamStore.currentPlaylist()?.id
    );

    readonly items = computed<ActorViewItem[]>(() => {
        // Read so a finished download shows at once (the lookups below
        // are plain reads of it).
        this.downloads.downloads();
        const now = Date.now();
        if (this.scope() === 'global') {
            return this.filmography().map((credit) => {
                const match = this.globalMatchFor(credit);
                return {
                    ...credit,
                    available: match !== null,
                    ...(match
                        ? {
                              availableIn: match.playlistName,
                              ...this.titleState(
                                  credit.mediaType,
                                  match.xtreamId,
                                  match.playlistId,
                                  now,
                                  () =>
                                      this.addedOf(
                                          credit.mediaType,
                                          match.xtreamId
                                      )
                              ),
                          }
                        : {}),
                };
            });
        }

        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        return this.filmography().map((credit) => {
            const match = this.portalMatchFor(credit);
            return {
                ...credit,
                available: match !== null,
                ...(match
                    ? this.titleState(
                          credit.mediaType,
                          match.id,
                          playlistId,
                          now,
                          () => match.added
                      )
                    : {}),
            };
        });
    });

    constructor() {
        // « Sur le disque » reads the download manager's list.
        void this.downloads.loadDownloads();
        // The bar and « vu »: the Films grid loads this account's positions
        // (xtream-catalog-facade), but this page may open first — a reload,
        // the search, the home page —, so it reads them itself, once.
        effect(() => {
            const playlistId = this.playlistId();
            if (!playlistId) return;
            untracked(() => {
                void this.xtreamStore
                    .loadAllPositions(playlistId)
                    .catch(() => undefined);
            });
        });
        effect(() => {
            const personId = this.personId();
            if (Number.isInteger(personId) && personId > 0) {
                void this.loadPerson(personId);
            }
        });
        // "This portal" follows the store, which reloads its catalog itself.
        onContentLanguageChange(() => this.refreshGlobalMatches());
    }

    onScopeChanged(scope: ActorViewScope): void {
        this.scope.set(scope);
        if (scope === 'global' && this.globalMatches() === null) {
            void this.loadGlobalMatches();
        }
    }

    openItem(item: ActorViewItem): void {
        if (!this.openTitle(item)) {
            this.openPortalSearch(item.title);
        }
    }

    /**
     * « ▶ Lire » and « ▶ Reprendre » (A2b): the title's sheet, asked to
     * play on arrival — a film presses its primary button (and resumes
     * where it was left), a series starts its episode in progress.
     */
    playItem(item: ActorViewItem): void {
        this.openTitle(item, withPlayOnArrival(undefined));
    }

    /**
     * C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
     * ect »): the sheet a card, « ▶ Lire » or « ▶ Reprendre » opens, asked
     * ahead when rested on (`urgent` once pressed). What no account has:
     * nothing — its click opens the search.
     */
    prefetchItem(item: ActorViewItem, urgent: boolean): void {
        const sheet = this.titleSheet(item);
        if (sheet) this.sheetPrefetch?.prefetch(sheet, urgent);
    }

    /** Where the title's sheet is, when the account (or another one) has it. */
    private titleSheet(item: ActorViewItem): TitleSheet | null {
        if (this.scope() === 'global') {
            const match = this.globalMatchFor(item);
            if (!match) return null;
            return {
                playlistId: match.playlistId,
                kind: match.type === 'movie' ? 'vod' : 'series',
                categoryId: match.categoryId,
                id: match.xtreamId,
            };
        }
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        const match = this.portalMatchFor(item);
        if (!playlistId || !match) return null;
        return {
            playlistId,
            kind: item.mediaType === 'movie' ? 'vod' : 'series',
            categoryId: match.categoryId,
            id: match.id,
        };
    }

    /** The title's sheet, when the account (or another one) has it. */
    private openTitle(
        item: ActorViewItem,
        state?: Record<string, unknown>
    ): boolean {
        const sheet = this.titleSheet(item);
        if (!sheet) return false;
        const { playlistId, kind, categoryId, id } = sheet;
        const path = ['/workspace/xtreams', playlistId, kind, categoryId, id];
        void (state
            ? this.router.navigate(path, { state })
            : this.router.navigate(path));
        return true;
    }

    /** History Back; the portal's default section when it opened the session. */
    goBack(): void {
        this.backNavigation.back(() =>
            workspacePortalCommands(this.route, 'xtreams')
        );
    }

    private openPortalSearch(title: string): void {
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        if (!playlistId) {
            return;
        }
        void this.router.navigate(
            ['/workspace/xtreams', playlistId, 'search'],
            { queryParams: { q: title } }
        );
    }

    /**
     * Where the viewer is with a title the account has (A4): the bar and
     * « vu » from this account's playback positions, « Nouveau » from its
     * catalog — both known for the open account only —, « Sur le disque »
     * from the downloads, whatever the account. A series has no bar: its
     * progress is per episode.
     */
    private titleState(
        mediaType: ActorFilmographyCredit['mediaType'],
        id: number,
        playlistId: string | undefined,
        now: number,
        added: () => string | number | undefined
    ): TitleState {
        const here =
            playlistId !== undefined &&
            playlistId === this.xtreamStore.currentPlaylist()?.id;
        if (mediaType === 'tv') {
            const started = here && this.xtreamStore.hasSeriesProgress(id);
            return {
                watched: false,
                isNew:
                    here &&
                    !started &&
                    !this.sheetOpened(playlistId, 'series', id) &&
                    isNewTitle(added(), now),
                onDisk: false,
            };
        }
        const progress = here
            ? this.xtreamStore.getProgressPercent(id, 'vod')
            : 0;
        const watched = here && this.xtreamStore.isWatched(id, 'vod');
        const playedAt = here
            ? savedAtMs(
                  this.xtreamStore.playbackPositions().get(`vod_${id}`)
                      ?.updatedAt
              )
            : Number.NaN;
        return {
            progress,
            watched,
            isNew:
                here &&
                !watched &&
                progress <= 0 &&
                !this.sheetOpened(playlistId, 'movie', id) &&
                isNewTitle(added(), now),
            onDisk:
                playlistId !== undefined &&
                this.downloads.isDownloaded(id, playlistId, 'vod'),
            ...(Number.isFinite(playedAt) ? { playedAt } : {}),
        };
    }

    /** Idée 22, C106 A: a title whose sheet was opened is no longer new. */
    private sheetOpened(
        playlistId: string | undefined,
        kind: OpenedSheetKind,
        id: number
    ): boolean {
        return this.openedSheets.openedIds(playlistId, kind).has(String(id));
    }

    /** « All portals » names a title of the open account by its id alone. */
    private addedOf(
        mediaType: ActorFilmographyCredit['mediaType'],
        id: number
    ): string | number | undefined {
        const added = mediaType === 'tv' ? this.serialAdded() : this.vodAdded();
        return added.get(id);
    }

    private portalMatchFor(credit: ActorFilmographyCredit) {
        const index =
            credit.mediaType === 'movie' ? this.vodIndex() : this.serialIndex();
        // The app's title, then the original: « The Odyssey » for « L'Odyssée ».
        const find = (title: string) =>
            lookupCatalogTitle(index, title, credit.year);
        return titleAliases(credit).map(find).find(Boolean) ?? null;
    }

    private globalMatchFor(
        credit: ActorFilmographyCredit
    ): CatalogTitleMatch | null {
        return pickTitleMatch(
            {
                type: credit.mediaType === 'movie' ? 'movie' : 'series',
                titles: titleAliases(credit),
                year: credit.year,
            },
            this.globalIndex()
        );
    }

    /**
     * "Show French content only" changed: the library matches were read
     * under the other value (Hugo, 17 Nov 2026 at 20:28: a film the library
     * holds only in German shown « dans votre bibliothèque »). Shown, they
     * are read again and stay until the new ones come; kept aside, they —
     * and any answer still on its way — are dropped, so "All portals" reads
     * them again when it opens.
     */
    private refreshGlobalMatches(): void {
        if (this.globalMatches() === null && !this.isMatchingGlobal()) {
            return;
        }
        if (this.scope() === 'global') {
            void this.loadGlobalMatches();
            return;
        }
        this.matchRequest.start();
        this.isMatchingGlobal.set(false);
        this.globalMatches.set(null);
    }

    private async loadGlobalMatches(): Promise<void> {
        // Guard against actor→actor navigation: a slow match for the
        // previous person must not overwrite the current one's results
        const requestedPersonId = this.personId();
        // The best known first, never cut by TITLE_MATCH_TITLE_LIMIT, each
        // followed by its original title.
        const titles = matchQueryTitles(sortByFame(this.filmography()));
        const matchToken = this.matchRequest.start();
        this.isMatchingGlobal.set(true);
        try {
            const matches = await this.titleMatch.matchTitles(titles);
            if (
                this.matchRequest.isLatest(matchToken) &&
                this.personId() === requestedPersonId
            ) {
                this.globalMatches.set(matches);
            }
        } finally {
            // Only the newest request may clear the indicator. Keying this
            // on the subject instead strands the spinner when the user
            // leaves the scope and no replacement request ever runs.
            if (this.matchRequest.isLatest(matchToken)) {
                this.isMatchingGlobal.set(false);
            }
        }
    }

    private async loadPerson(personId: number): Promise<void> {
        this.isLoading.set(true);
        this.globalMatches.set(null);
        const person = await this.tmdbEnrichment.getPersonDetails(personId);
        if (personId !== this.personId()) {
            return;
        }
        this.profile.set(person ? mapPersonProfile(person) : null);
        // « tout les films et series qu'il a fait » (Hugo, 17 Nov 2026 at
        // 13:22): every credit, not the 80 newest.
        this.filmography.set(
            person ? mapPersonFilmography(person, Number.POSITIVE_INFINITY) : []
        );
        this.isLoading.set(false);
        if (this.scope() === 'global') {
            void this.loadGlobalMatches();
        }
    }
}
