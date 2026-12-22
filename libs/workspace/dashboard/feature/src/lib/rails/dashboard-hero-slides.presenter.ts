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
import {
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
    HERO_NO_OWN_TITLES,
    pickDashboardHeroSources,
    type DashboardHeroSource,
    type DashboardHeroSourceInput,
} from './dashboard-hero-slides.utils';
import { dashboardHeroFirstPlaces } from './dashboard-hero-places';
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
import { dashboardTitleDisplay } from './dashboard-title-display.util';
import {
    DASHBOARD_HERO_TYPE_LABEL_KEYS,
    dashboardHeroAddedThisWeek,
    dashboardHeroFavorite,
    dashboardHeroReasonLabelKey,
    dashboardHeroSlideId,
    dashboardHeroSlideTitle,
    dashboardHeroSourceLabel,
    dashboardHeroTechnicalLine,
    type DashboardHeroTranslate,
} from './dashboard-hero-slide-fields';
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

const isFilmOrSeries = (item: Pick<PortalActivityItem, 'type'>) =>
    item.type === 'movie' || item.type === 'series';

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
     * page's cards read, so Films' showcase reads nothing more. On the home
     * page, read once its own rows are in, as its cards do
     * (3R-DEMARRAGE-PAYS-APRES-ACCUEIL-F1); Films' and Series' showcase
     * (`ownSources`) never waits for the home page's rows.
     */
    private readonly titleCountries = injectDashboardTitleCountries(
        this.data,
        () => !!this.ownSources || this.data.dashboardReady()
    );
    private readonly heroDraw = inject(DashboardHeroDraw);
    private readonly heroTmdb = inject(DashboardHeroTmdbService);
    private readonly translate = inject(TranslateService);
    private readonly instant: DashboardHeroTranslate = (key, params) =>
        this.translate.instant(key, params);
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
     * inserted it again moments later, moving every rail below twice. Once
     * over it does not come back: a later reload, which may bring nothing,
     * must not shift the page either.
     */
    private readonly firstLoad = linkedSignal<boolean, boolean>({
        source: () =>
            this.slides().length === 0 &&
            (this.ownSources
                ? this.ownSources.loading()
                : this.data.globalRecentLoading() ||
                  !this.data.continueWatchingSettled() ||
                  this.data.globalFavoritesLoading() ||
                  this.data.xtreamRecentlyAddedLoading()),
        computation: (loading, previous) =>
            previous?.value === false ? false : loading,
    });

    /**
     * The skeleton: the first load, or a title still waiting for TMDB to say
     * whether it has a wide image — the showcase appears with its first real
     * backdrop, never with a poster swapped a moment later. That title holds
     * the showcase's place even once the first load is over: the home page
     * opened without an account, then with its first one, drew « Nouveautés »
     * at the top, and the showcase pushed it 386 px down half a second later,
     * from under the pointer (3R-E2E-SHEET-HOVER-796-INSTABLE-F2, 22 Dec
     * 2026). Its place now comes with the rows, in the same frame.
     */
    readonly loading = computed(() => {
        const firstLoad = this.firstLoad();
        return (
            this.slides().length === 0 &&
            (firstLoad || this.sources().length > 0)
        );
    });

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

    /**
     * The user's own titles only fill the places the newest ones leave, so
     * they wait for the newest to be read. Read first at launch, one of them
     * stood on the hero for a moment, then gave way; and alone there, its
     * wide image was asked for at once: failing, it left the title out for
     * the whole launch. The first read always ends — at once without an
     * Xtream account, with nothing when it fails — and never comes back.
     */
    private readonly heroInput = computed<DashboardHeroSourceInput>(() => {
        // The old Aurora's showcase: the newest films and series, drawn
        // for the launch (the 20 newest of each, as « Nouveautés » and
        // « Nouvelles séries » read them).
        const recentlyAdded = this.heroDraw.order([
            ...this.data.xtreamRecentlyAddedMovies(),
            ...this.data.xtreamRecentlyAddedSeries(),
        ]);
        if (this.data.xtreamRecentlyAddedLoading()) {
            return { ...HERO_NO_OWN_TITLES, recentlyAdded };
        }
        const own = (item: PortalActivityItem) =>
            this.featurable(item) && isFilmOrSeries(item);
        return {
            continueItems: this.data
                .continueWatchingItems()
                .filter(this.featurable),
            favorites: this.data.globalFavoriteItems().filter(own),
            recentlyAdded,
            // Until the resume candidates are known the newest row may be one
            // of them; featuring it as the fallback would swap the slide.
            mostRecent: this.data.continueWatchingSettled()
                ? (this.data.globalRecentItems().find(own) ?? null)
                : null,
        };
    });

    /**
     * Never a poster standing upright in the showcase (Hugo, 17 Nov 2026 at
     * 22:12: « il y a certaines affiches où ils sont en vertical. Et du coup,
     * ils prennent pas toute la vitrine »): a title with no wide image is
     * left out, and the next of its kind takes its place. A title TMDB has
     * not answered for yet keeps its place, off screen, until it does.
     */
    private readonly wideSources = computed(() =>
        this.placesWhere((source) =>
            ['ready', 'pending'].includes(this.wideImageState(source.item))
        )
    );

    /**
     * The posters' places: every title but one whose wide images all
     * failed to load — that one leaves either way (17 Nov 2026 at 22:12).
     */
    private readonly posterSources = computed(() =>
        this.placesWhere(
            (source) => this.wideImageState(source.item) !== 'broken'
        )
    );

    /**
     * The wide images do not fill every place — TMDB switched off or
     * unreachable, and a provider that lists posters only (Hugo's: 131,617
     * of 131,619 titles, 17 Nov 2026): the showcase then keeps the posters,
     * whole and sharp beside the text, rather than lose its titles. One
     * title back from its sheet with a wide image no longer turns five
     * slides into one (C529 B, Hugo, 12 Dec 2026 at 13:35). A title still
     * waiting for its wide image keeps its place: TMDB on, nothing changes.
     */
    private readonly postersOnly = computed(
        () => this.wideSources().length < this.posterSources().length
    );

    private readonly sources = computed<readonly DashboardHeroSource[]>(() =>
        this.postersOnly() ? this.posterSources() : this.wideSources()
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

    /** The first places of Films' titles, or the home page's draw. */
    private placesWhere(
        canFeature: (source: DashboardHeroSource) => boolean
    ): DashboardHeroSource[] {
        return this.ownSources
            ? dashboardHeroFirstPlaces(this.ownSources.sources(), canFeature)
            : pickDashboardHeroSources({ ...this.heroInput(), canFeature });
    }

    /**
     * Whether a title has a wide image to fill the showcase: `ready` when
     * one is known and has not failed, `pending` while TMDB has not answered
     * yet, `broken` when every one it had failed, `none` when it has none
     * (on Hugo's catalogue, 17 Nov 2026, 131,617 of 131,619 films and
     * series carry no provider backdrop: the showcase's wide images are
     * TMDB's).
     */
    private wideImageState(
        item: PortalActivityItem
    ): 'ready' | 'pending' | 'broken' | 'none' {
        const extras = this.extrasFor(item);
        if (this.artworkFor(item, extras).backdropSource === 'backdrop') {
            return 'ready';
        }
        const failed = this.failedImages();
        const urls = this.wideCandidates(item, extras);
        // Its wide image still decoding apart, or TMDB yet to answer: it
        // keeps its place, off screen.
        if (
            (this.decodeFirst && urls.some((url) => !failed[url])) ||
            (this.heroTmdb.isEnabled() &&
                !this.tmdbExtras().has(this.heroTmdb.keyFor(item)))
        ) {
            return 'pending';
        }
        const textless = this.sharpBackdrop(extras?.textlessBackdropUrl);
        const known = textless ? [textless, ...urls] : urls;
        return known.length > 0 && known.every((url) => failed[url])
            ? 'broken'
            : 'none';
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
        // Among the posters, never a wide image (Hugo, 17 Nov 2026 at 22:12).
        const artwork = this.postersOnly()
            ? resolveDashboardHeroArtwork(
                  { posterUrl: dashboardPosterUrl(item.poster_url) },
                  this.failedImages()
              )
            : this.artworkFor(item, extras);

        // Watch kind: a Stalker embedded-VOD show routes as a movie
        const watchKind = resolvePortalActivityWatchKind(item) ?? item.type;
        const episodeBadge = buildDashboardEpisodeBadge(
            item,
            position,
            this.instant
        );
        // A film or a series is written as the old Aurora wrote it ("FR -
        // Trance" → "Trance" under a framed "FR"), its closing country kept
        // only where it tells two of its account's titles apart (D798).
        const countries = this.titleCountries(item.playlist_id, item.type);
        const display = dashboardTitleDisplay(item.title, countries);
        return {
            ...artwork,
            id: dashboardHeroSlideId(source),
            kind: source.kind,
            contentType: item.type,
            title: dashboardHeroSlideTitle(
                display.name,
                watchKind,
                episodeBadge
            ),
            language: display.language,
            newThisWeek: dashboardHeroAddedThisWeek(source),
            technical: dashboardHeroTechnicalLine(
                item.title,
                extras?.runtimeMinutes ?? null,
                this.instant
            ),
            favorite: dashboardHeroFavorite(this.data, source),
            typeLabelKey: DASHBOARD_HERO_TYPE_LABEL_KEYS[watchKind],
            reasonLabelKey: dashboardHeroReasonLabelKey(source),
            episodeBadge,
            rating: extras?.rating ?? null,
            genres: extras?.genres ?? [],
            // The year the cleaned name gave up stays on screen, as a chip.
            year: extras?.year ?? item.release_year ?? display.year ?? null,
            source: dashboardHeroSourceLabel(item, this.instant),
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
            (candidate) => dashboardHeroSlideId(candidate) === slideId
        );
        return source ? this.data.toggleXtreamFavorite(source.item) : null;
    }
}
