import { isCatalogUnavailable } from '@iptvnator/shared/interfaces';
import {
    computed,
    effect,
    inject,
    Injectable,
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
import {
    dashboardHeroFirstPlaces,
    dashboardHeroThumbnailRow,
} from './dashboard-hero-places';
import { dashboardHeroSkeleton } from './dashboard-hero-skeleton';
import {
    DASHBOARD_HERO_DECODE_FIRST,
    DASHBOARD_HERO_IMAGE_DECODER,
    DASHBOARD_HERO_SCREEN_PIXELS,
} from './dashboard-hero-image-decoder';
import { DashboardHeroImages } from './dashboard-hero-images';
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
import { vitrineWay } from './dashboard-hero-ab';
import { injectDashboardHeroStills } from './dashboard-hero-still';
import {
    dashboardHeroWideCandidates,
    dashboardHeroWideImages,
} from './dashboard-hero-wide-images';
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
     * page's cards read, so Films' showcase reads nothing more.
     */
    private readonly titleCountries = injectDashboardTitleCountries(this.data);
    private readonly heroDraw = inject(DashboardHeroDraw);
    private readonly heroTmdb = inject(DashboardHeroTmdbService);
    private readonly translate = inject(TranslateService);
    private readonly instant: DashboardHeroTranslate = (key, params) =>
        this.translate.instant(key, params);
    private readonly languageTick = injectTranslationTick();

    private readonly screenPixels = inject(DASHBOARD_HERO_SCREEN_PIXELS);
    /** Films and Series: every wide image decoded apart before it shows (#11). */
    private readonly decodeFirst = inject(DASHBOARD_HERO_DECODE_FIRST);
    private readonly asBefore = vitrineWay() === 'V0';
    /** And the first title's kept drawn: the next visit decodes nothing for it. */
    private readonly stills = injectDashboardHeroStills(this.decodeFirst, () =>
        this.postersOnly() || this.slides().length < this.sources().length
            ? null
            : (this.slides()[0]?.backdropUrl ?? null)
    );
    private readonly images = new DashboardHeroImages(
        inject(DASHBOARD_HERO_IMAGE_DECODER),
        this.stills.keys()
    );
    /** Films' own titles, when the hero is the old Aurora's Films showcase. */
    private readonly ownSources = inject(DASHBOARD_HERO_SOURCES, {
        optional: true,
    });
    private readonly shownTitles = inject(DashboardHeroShownTitles);
    private readonly failedImages = this.images.failed;
    private readonly readyImages = this.images.ready;
    private readonly tmdbExtras = signal<
        ReadonlyMap<string, DashboardHeroTmdbExtras | null>
    >(new Map(this.heroTmdb.answers));
    private readonly requestedTmdbKeys = new Set<string>();

    /**
     * Every source that can feature a title counts, not only the history: the
     * Xtream recently-added query waits for the favorites, so dropping the
     * skeleton when the history resolved empty removed the hero and inserted
     * it again moments later, moving every rail below twice.
     */
    readonly loading = dashboardHeroSkeleton({
        empty: () => this.slides().length === 0,
        sourcesLoading: () =>
            this.ownSources
                ? this.ownSources.loading()
                : this.data.globalRecentLoading() ||
                  !this.data.continueWatchingSettled() ||
                  this.data.globalFavoritesLoading() ||
                  this.data.xtreamRecentlyAddedLoading(),
        titleWaiting: () => this.sources().length > 0,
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

    /** The thumbnails' places: a title still off screen keeps its own. */
    readonly thumbnails = computed(() =>
        dashboardHeroThumbnailRow(this.sources(), this.shownSources())
    );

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
            // Each place's best wide image that has not failed, decoded
            // apart, and that one only; a failed one hands the decode to the
            // next (#11). Each title decoded two, and showed one of them.
            effect(() => {
                const failed = this.failedImages();
                const urls = this.sources()
                    .map((source) =>
                        (this.asBefore
                            ? dashboardHeroWideCandidates
                            : dashboardHeroWideImages)(
                            source.item,
                            this.extrasFor(source.item),
                            this.screenPixels
                        ).find((url) => !failed[url])
                    )
                    .filter((url): url is string => !!url);
                untracked(() =>
                    urls.forEach((url) => this.images.prepare(url))
                );
            });
        }
    }

    markImageFailed(url: string): void {
        this.images.markFailed(url);
    }

    private loadTmdbExtras(item: PortalActivityItem, key: string): void {
        if (this.requestedTmdbKeys.has(key)) {
            return;
        }
        this.requestedTmdbKeys.add(key);
        const known = this.tmdbExtras().get(key);
        if (known !== undefined) {
            this.prepareTextless(known);
            return;
        }
        void this.heroTmdb.getExtras(item).then((extras) => {
            this.tmdbExtras.update((state) => new Map(state).set(key, extras));
            this.prepareTextless(extras);
        });
    }

    /**
     * The home page shows a wide image at once, and switches to the one with
     * no text when it is decoded. Films and Series ask for it in the order
     * of their places (the constructor's effect).
     */
    private prepareTextless(extras: DashboardHeroTmdbExtras | null): void {
        const textless = this.sharpBackdrop(extras?.textlessBackdropUrl);
        if (textless && (this.asBefore || !this.decodeFirst)) {
            this.images.prepare(textless);
        }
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
                    ...dashboardHeroWideCandidates(
                        item,
                        extras,
                        this.screenPixels
                    ).map(drawable),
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
        const urls = dashboardHeroWideImages(item, extras, this.screenPixels);
        // Its wide image still decoding apart, or TMDB yet to answer: it
        // keeps its place, off screen.
        if (
            (this.decodeFirst && urls.some((url) => !failed[url])) ||
            (this.heroTmdb.isEnabled() &&
                !this.tmdbExtras().has(this.heroTmdb.keyFor(item)))
        ) {
            return 'pending';
        }
        return urls.length > 0 && urls.every((url) => failed[url])
            ? 'broken'
            : 'none';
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
            still: this.stills.get(artwork.backdropUrl ?? ''),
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
