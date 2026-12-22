import { isCatalogUnavailable } from '@iptvnator/shared/interfaces';
import {
    computed,
    effect,
    inject,
    Injectable,
    linkedSignal,
    signal,
    untracked,
} from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { injectTranslationTick } from '@iptvnator/services';
import { splitSeasonSuffix } from '@iptvnator/portal/shared/util';
import {
    playlistDisplayLabel,
    resolvePortalActivityWatchKind,
    type PortalActivityItem,
} from '@iptvnator/shared/interfaces';
import {
    DashboardDataService,
    isHiddenDashboardTitle,
} from '@iptvnator/workspace/dashboard/data-access';
import {
    hiddenTitleKeysOf,
    XtreamHiddenTitlesService,
} from '@iptvnator/portal/xtream/data-access';
import {
    DashboardHeroTmdbService,
    type DashboardHeroTmdbExtras,
} from './dashboard-hero-tmdb.service';
import {
    dashboardHeroHue,
    resolveDashboardHeroArtwork,
    type DashboardHeroSlide,
} from './dashboard-hero.utils';
import {
    dashboardHeroItemKey,
    HERO_SLOT_TYPES,
    pickDashboardHeroSources,
    type DashboardHeroSource,
    type DashboardHeroSourceInput,
} from './dashboard-hero-slides.utils';
import {
    DASHBOARD_HERO_DECODE_FIRST,
    DASHBOARD_HERO_IMAGE_DECODER,
    DASHBOARD_HERO_SCREEN_PIXELS,
} from './dashboard-hero-image-decoder';
import {
    dashboardHeroActionsFor,
    dashboardHeroDownloadFor,
} from './dashboard-hero-actions';
import {
    DASHBOARD_HERO_SOURCES,
    DashboardHeroShownTitles,
} from './dashboard-hero-sources';
import {
    dashboardTitleDisplay,
    dashboardTitleQualities,
} from './dashboard-title-display.util';
import { DashboardHeroDraw } from './dashboard-hero-draw';
import { dashboardHeroSecondImages } from './dashboard-hero-second-image';
import { injectDashboardTitleCountries } from './dashboard-rail-countries';
import {
    dashboardHeroBackdropUrl,
    dashboardPosterUrl,
} from './dashboard-image-quality';
import {
    buildDashboardEpisodeBadge,
    playbackProgressPercent,
} from './dashboard-playback.utils';

const TYPE_LABEL_KEYS = {
    live: 'WORKSPACE.DASHBOARD.TYPE_LIVE',
    movie: 'WORKSPACE.DASHBOARD.TYPE_MOVIE',
    series: 'WORKSPACE.DASHBOARD.TYPE_SERIES',
} as const;

const isFilmOrSeries = (item: Pick<PortalActivityItem, 'type'>) =>
    item.type === 'movie' || item.type === 'series';

/** "Nouveau cette semaine": the old showcase's 7 days (BandeauVitrine.tsx:25). */
const NEW_THIS_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const PROVIDER_LABEL_KEYS = {
    xtream: 'WORKSPACE.DASHBOARD.XTREAM',
    stalker: 'WORKSPACE.DASHBOARD.STALKER',
    m3u: 'WORKSPACE.DASHBOARD.M3U',
} as const;

/**
 * Builds the cinematic hero's rotation slides from the dashboard data:
 * which titles are featured (`pickDashboardHeroSources`, drawn by
 * `DashboardHeroDraw`), their artwork, TMDB extras, playback progress and
 * actions. Films and series only: no channel is ever featured.
 *
 * Component-provided next to the hero. TMDB extras are fetched per featured title after first paint,
 * memoized by `DashboardHeroTmdbService`, and vanish immediately when the
 * user opts out of TMDB mid-session.
 */
@Injectable()
export class DashboardHeroSlidesPresenter {
    private readonly data = inject(DashboardDataService);
    /**
     * D798: a title's account, for its closing country — the keys the home
     * page's cards read, so Films' showcase reads nothing more.
     */
    private readonly titleCountries = injectDashboardTitleCountries(this.data);
    private readonly heroDraw = inject(DashboardHeroDraw);
    private readonly heroTmdb = inject(DashboardHeroTmdbService);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();

    private readonly decodeImage = inject(DASHBOARD_HERO_IMAGE_DECODER);
    private readonly screenPixels = inject(DASHBOARD_HERO_SCREEN_PIXELS);
    /** Films and Series: every wide image decoded apart before it shows (#11). */
    private readonly decodeFirst = inject(DASHBOARD_HERO_DECODE_FIRST);
    /** Films' own titles, when the hero is the old Aurora's Films showcase. */
    private readonly ownSources = inject(DASHBOARD_HERO_SOURCES, {
        optional: true,
    });
    private readonly shownTitles = inject(DashboardHeroShownTitles);
    private readonly failedImages = signal<Record<string, true>>({});
    /** Patched-in images, loaded and decoded: a slide may switch to them. */
    private readonly readyImages = signal<Record<string, true>>({});
    /** Decodes on their way: each image decodes once, however often asked. */
    private readonly decodingImages = new Set<string>();
    private readonly tmdbExtras = signal<
        ReadonlyMap<string, DashboardHeroTmdbExtras | null>
    >(new Map());
    private readonly requestedTmdbKeys = new Set<string>();

    /**
     * Nothing to feature yet and a source that can feature a title is still
     * on its first load. Every such source counts, not only the history:
     * the Xtream recently-added query waits for the favorites, so dropping
     * the skeleton when the history resolved empty removed the hero and
     * inserted it again moments later, moving every rail below twice. A
     * title still waiting for TMDB to say whether it has a wide image counts
     * too: the showcase appears with its first real backdrop, never with a
     * poster swapped a moment later. Once the skeleton has gone it does not
     * come back: a later reload must not shift the page either.
     */
    readonly loading = linkedSignal<boolean, boolean>({
        source: () =>
            this.slides().length === 0 &&
            ((this.ownSources
                ? this.ownSources.loading()
                : this.data.globalRecentLoading() ||
                  !this.data.continueWatchingSettled() ||
                  this.data.globalFavoritesLoading() ||
                  this.data.xtreamRecentlyAddedLoading()) ||
                this.sources().length > 0),
        computation: (loading, previous) =>
            previous?.value === false ? false : loading,
    }).asReadonly();

    /**
     * C77 A (Hugo, 19 Nov 2026 at 14:29): a title hidden from Films or
     * Series is never featured here, wherever it comes from — the newest
     * additions come without it already; what he started or saved keeps
     * its own row below.
     */
    private readonly hiddenTitles = inject(XtreamHiddenTitlesService);
    private readonly hiddenKeys = computed(() =>
        hiddenTitleKeysOf(this.hiddenTitles.titles())
    );
    private readonly featurable = (item: PortalActivityItem) =>
        !isCatalogUnavailable(item) &&
        !isHiddenDashboardTitle(item, this.hiddenKeys());

    private readonly heroInput = computed<DashboardHeroSourceInput>(() => ({
        continueItems: this.data
            .continueWatchingItems()
            .filter(this.featurable),
        favorites: this.data
            .globalFavoriteItems()
            .filter((item) => this.featurable(item) && isFilmOrSeries(item)),
        // The old Aurora's showcase: the newest films and series, drawn
        // for the launch (the 20 newest of each, as « Nouveautés » and
        // « Nouvelles séries » read them).
        recentlyAdded: this.heroDraw.order([
            ...this.data.xtreamRecentlyAddedMovies(),
            ...this.data.xtreamRecentlyAddedSeries(),
        ]),
        // Until the resume candidates are known the newest row may be one
        // of them; featuring it as the fallback would swap the slide.
        mostRecent: this.data.continueWatchingSettled()
            ? (this.data
                  .globalRecentItems()
                  .find(
                      (item) => this.featurable(item) && isFilmOrSeries(item)
                  ) ?? null)
            : null,
    }));

    /**
     * Never a poster standing upright in the showcase (Hugo, 17 Nov 2026 at
     * 22:12: « il y a certaines affiches où ils sont en vertical. Et du coup,
     * ils prennent pas toute la vitrine »): a title with no wide image is
     * left out, and the next of its kind takes its place. A title TMDB has
     * not answered for yet keeps its place, off screen, until it does.
     */
    private readonly wideSources = computed(() =>
        this.ownSources
            ? this.firstPlaces(
                  this.ownSources.sources(),
                  (source) => this.wideImageState(source.item) !== 'none'
              )
            : pickDashboardHeroSources({
                  ...this.heroInput(),
                  canFeature: (source) =>
                      this.wideImageState(source.item) !== 'none',
              })
    );

    /**
     * No title has a wide image at all — TMDB switched off or unreachable,
     * and a provider that lists posters only (Hugo's: 131,617 of 131,619
     * titles, 17 Nov 2026): the showcase then keeps the posters, whole and
     * sharp beside the text, rather than vanish from the Home screen.
     */
    private readonly postersOnly = computed(
        () => this.wideSources().length === 0
    );

    private readonly sources = computed<readonly DashboardHeroSource[]>(() =>
        this.postersOnly()
            ? this.ownSources
                ? this.firstPlaces(this.ownSources.sources())
                : pickDashboardHeroSources(this.heroInput())
            : this.wideSources()
    );

    /** The places on screen: with wide images, those whose image is known. */
    private readonly shownSources = computed(() =>
        this.postersOnly()
            ? this.sources()
            : this.sources().filter(
                  (source) => this.wideImageState(source.item) === 'ready'
              )
    );

    readonly slides = computed<DashboardHeroSlide[]>(() => {
        this.languageTick();
        return this.shownSources().map((source) => this.toSlide(source));
    });

    /**
     * C261: each slide's second wide image, at the size of its first, by
     * slide id — in Films' and Series' showcase only; the home page has none.
     */
    readonly secondImages = computed<ReadonlyMap<string, string>>(() =>
        this.ownSources
            ? dashboardHeroSecondImages(
                  this.slides(),
                  this.shownSources().map((source) =>
                      this.sharpBackdrop(
                          this.extrasFor(source.item)?.secondBackdropUrl
                      )
                  )
              )
            : new Map()
    );

    constructor() {
        if (!this.ownSources) {
            // What the showcase shows stays for the launch and sits out the
            // next — the home page's draw only: Films' titles never count.
            effect(() => {
                const keys = this.shownSources()
                    .filter((source) => source.kind === 'added')
                    .map((source) => dashboardHeroItemKey(source.item));
                untracked(() => this.heroDraw.remember(keys));
            });

            // The home page notes what it features, so Films features others
            // (the old Aurora's D286, `vitrineDeLAccueil`).
            effect(() => {
                const keys = new Set(
                    this.sources().map((source) =>
                        dashboardHeroItemKey(source.item)
                    )
                );
                untracked(() => this.shownTitles.keys.set(keys));
            });
        }

        effect(() => {
            if (!this.heroTmdb.isEnabled()) {
                return;
            }
            // Keys read here, tracked: they carry the TMDB language, so a
            // language change loads the localized overview and genres.
            const requests = this.sources()
                .map((source) => source.item)
                .filter((item) => item.type !== 'live')
                .map((item) => ({ item, key: this.heroTmdb.keyFor(item) }));
            untracked(() =>
                requests.forEach(({ item, key }) =>
                    this.loadTmdbExtras(item, key)
                )
            );
        });

        if (this.decodeFirst) {
            // Each place's first wide image that has not failed, decoded
            // apart; a failed one hands the decode to the next (#11).
            effect(() => {
                const failed = this.failedImages();
                const urls = this.sources()
                    .map((source) =>
                        this.wideCandidates(
                            source.item,
                            this.extrasFor(source.item)
                        ).find((url) => !failed[url])
                    )
                    .filter((url): url is string => !!url);
                untracked(() => urls.forEach((url) => this.prepareImage(url)));
            });
        }
    }

    /**
     * Films' places: its titles in their order, the first five that may be
     * featured (a title with no wide image gives its place to the next, as
     * on the home page). Stops at five: a hundred titles are not all judged.
     */
    private firstPlaces(
        candidates: readonly DashboardHeroSource[],
        canFeature: (source: DashboardHeroSource) => boolean = () => true
    ): DashboardHeroSource[] {
        const places: DashboardHeroSource[] = [];
        for (const source of candidates) {
            if (places.length >= HERO_SLOT_TYPES.length) {
                break;
            }
            if (source.item.type !== 'live' && canFeature(source)) {
                places.push(source);
            }
        }
        return places;
    }

    markImageFailed(url: string): void {
        this.failedImages.update((state) =>
            state[url] ? state : { ...state, [url]: true }
        );
    }

    private loadTmdbExtras(item: PortalActivityItem, key: string): void {
        if (this.requestedTmdbKeys.has(key)) {
            return;
        }
        this.requestedTmdbKeys.add(key);
        void this.heroTmdb.getExtras(item).then((extras) => {
            this.tmdbExtras.update((state) => new Map(state).set(key, extras));
            const textless = this.sharpBackdrop(extras?.textlessBackdropUrl);
            if (textless) {
                this.prepareImage(textless);
            }
        });
    }

    /** A backdrop address at the size the screen needs to keep it sharp. */
    private sharpBackdrop(url: string | null | undefined): string | null {
        return dashboardHeroBackdropUrl(url, this.screenPixels) ?? null;
    }

    private extrasFor(
        item: PortalActivityItem
    ): DashboardHeroTmdbExtras | null {
        // Single reactive read, gated on the TMDB opt-in
        return this.heroTmdb.isEnabled()
            ? (this.tmdbExtras().get(this.heroTmdb.keyFor(item)) ?? null)
            : null;
    }

    /**
     * Hugo's order of wide images (17 Nov 2026, point 18): the best one with
     * no text on it, once ready; else one that may carry text, the
     * provider's own then TMDB's — each at the size the screen needs. The
     * poster is only what is left when none loads, and such a title leaves
     * the showcase (`wideImageState`).
     */
    private artworkFor(
        item: PortalActivityItem,
        extras: DashboardHeroTmdbExtras | null
    ) {
        const textless = this.sharpBackdrop(extras?.textlessBackdropUrl);
        const ready = this.readyImages();
        // Films and Series: the provider's and TMDB's too, once decoded (#11).
        const drawable = (url: string) =>
            !this.decodeFirst || ready[url] ? url : null;
        return resolveDashboardHeroArtwork(
            {
                backdropUrls: [
                    textless && ready[textless] ? textless : null,
                    ...this.wideCandidates(item, extras).map(drawable),
                ],
                posterUrl: dashboardPosterUrl(item.poster_url),
            },
            this.failedImages()
        );
    }

    /**
     * Whether a title has a wide image to fill the showcase: `ready` when
     * one is known and has not failed, `pending` while TMDB has not answered
     * yet, `none` when it has no other (on Hugo's catalogue, 17 Nov 2026,
     * 131,617 of 131,619 films and series carry no provider backdrop: the
     * showcase's wide images are TMDB's).
     */
    private wideImageState(
        item: PortalActivityItem
    ): 'ready' | 'pending' | 'none' {
        if (
            this.artworkFor(item, this.extrasFor(item)).backdropSource ===
            'backdrop'
        ) {
            return 'ready';
        }
        // Its wide image still decoding apart: it keeps its place, off screen.
        if (this.decodeFirst) {
            const failed = this.failedImages();
            if (
                this.wideCandidates(item, this.extrasFor(item)).some(
                    (url) => !failed[url]
                )
            ) {
                return 'pending';
            }
        }
        if (!this.heroTmdb.isEnabled()) {
            return 'none';
        }
        return this.tmdbExtras().has(this.heroTmdb.keyFor(item))
            ? 'none'
            : 'pending';
    }

    /** The wide images that may carry text, in Hugo's order: the provider's, then TMDB's. */
    private wideCandidates(
        item: PortalActivityItem,
        extras: DashboardHeroTmdbExtras | null
    ): string[] {
        return [
            this.sharpBackdrop(item.backdrop_url),
            this.sharpBackdrop(extras?.backdropUrl),
        ].filter((url): url is string => !!url);
    }

    private prepareImage(url: string): void {
        if (
            this.readyImages()[url] ||
            this.failedImages()[url] ||
            this.decodingImages.has(url)
        ) {
            return;
        }
        this.decodingImages.add(url);
        this.decodeImage(url).then(
            () =>
                this.readyImages.update((state) =>
                    state[url] ? state : { ...state, [url]: true }
                ),
            () => this.markImageFailed(url)
        );
    }

    private toSlide(source: DashboardHeroSource): DashboardHeroSlide {
        const item = source.item;
        const extras = this.extrasFor(item);
        const position = this.data.getPlaybackPositionForItem(item);
        const artwork = this.artworkFor(item, extras);

        // Watch kind: a Stalker embedded-VOD show routes as a movie
        const watchKind = resolvePortalActivityWatchKind(item) ?? item.type;
        const episodeBadge = buildDashboardEpisodeBadge(
            item,
            position,
            (key, params) => this.translate.instant(key, params)
        );
        // A film or a series is written as the old Aurora wrote it ("FR -
        // Trance" → "Trance" under a framed "FR"), its closing country kept
        // only where it tells two of its account's titles apart (D798).
        const countries = this.titleCountries(item.playlist_id, item.type);
        const display = dashboardTitleDisplay(item.title, countries);
        const name = display.name;
        // The old showcase's line after the language: "4K · 1 h 52".
        const runtime = extras?.runtimeMinutes ?? null;
        const technical = [
            ...dashboardTitleQualities(item.title),
            ...(runtime ? [this.runtimeLabel(runtime)] : []),
        ];
        const canStar = item.source === 'xtream' && source.kind !== 'continue';
        return {
            ...artwork,
            id: `${source.kind}:${dashboardHeroItemKey(item)}`,
            kind: source.kind,
            contentType: item.type,
            // "Большая фарма (1 сезон)" → "Большая фарма" only while the
            // episode badge names the season; without a badge the marker is
            // the sole season identity of a per-season catalog entry. A movie
            // keeps its name as is.
            title:
                watchKind === 'series' && episodeBadge
                    ? splitSeasonSuffix(name).title
                    : name,
            language: display.language,
            newThisWeek: addedThisWeek(source),
            technical: technical.length ? technical.join(' · ') : null,
            favorite: canStar
                ? {
                      active:
                          source.kind === 'favorite' ||
                          this.data.isXtreamFavorite(item),
                  }
                : null,
            typeLabelKey: TYPE_LABEL_KEYS[watchKind],
            reasonLabelKey: this.reasonLabelKey(source),
            episodeBadge,
            rating: extras?.rating ?? null,
            genres: extras?.genres ?? [],
            // The year the cleaned name gave up stays on screen, as a chip.
            year: extras?.year ?? item.release_year ?? display.year ?? null,
            source: playlistDisplayLabel(
                item.playlist_name,
                this.translate.instant(
                    item.source
                        ? PROVIDER_LABEL_KEYS[item.source]
                        : 'WORKSPACE.DASHBOARD.PROVIDER'
                )
            ),
            // A channel's programme lines: never filled, no channel here.
            programmeTitle: null,
            category: null,
            timeRange: null,
            description: extras?.overview ?? null,
            progress: playbackProgressPercent(position),
            accentHue: dashboardHeroHue(item.title),
            ...dashboardHeroActionsFor(this.data, source, position, watchKind),
            // The old Films showcase's third round, where Films offers it.
            download: this.ownSources?.offersDownload?.()
                ? dashboardHeroDownloadFor(this.data, source)
                : null,
        };
    }

    /**
     * The showcase's star: adds the slide's film or series to the favorites,
     * or removes it (the favorites reload on the change and the star follows).
     */
    toggleFavorite(slideId: string): Promise<boolean> | null {
        const source = this.sources().find(
            (candidate) =>
                `${candidate.kind}:${dashboardHeroItemKey(candidate.item)}` ===
                slideId
        );
        return source ? this.data.toggleXtreamFavorite(source.item) : null;
    }

    /** "1 h 52" (minutes on two digits) or "48 min", as the old showcase. */
    private runtimeLabel(minutes: number): string {
        const hours = Math.floor(minutes / 60);
        const rest = minutes % 60;
        return hours > 0
            ? this.translate.instant('WORKSPACE.DASHBOARD.HERO_RUNTIME', {
                  hours,
                  minutes: String(rest).padStart(2, '0'),
              })
            : this.translate.instant('PORTALS.DETAIL.DURATION_MINUTES', {
                  minutes: rest,
              });
    }

    private reasonLabelKey(source: DashboardHeroSource): string {
        switch (source.kind) {
            case 'continue':
                return 'WORKSPACE.DASHBOARD.CONTINUE_WATCHING';
            case 'favorite':
                return 'WORKSPACE.DASHBOARD.HERO_FAVORITE';
            case 'added':
                return 'WORKSPACE.DASHBOARD.HERO_RECENTLY_ADDED';
            case 'recent':
                return 'WORKSPACE.DASHBOARD.RECENTLY_WATCHED';
        }
    }
}

/** Whether the catalog added this title 7 days ago at most. */
function addedThisWeek(source: DashboardHeroSource): boolean {
    if (source.kind !== 'added') return false;
    const addedAt = Date.parse(source.item.added_at ?? '');
    const age = Date.now() - addedAt;
    // A clock a minute ahead of the provider's still counts as just added.
    return (
        Number.isFinite(addedAt) && age >= -60_000 && age <= NEW_THIS_WEEK_MS
    );
}
