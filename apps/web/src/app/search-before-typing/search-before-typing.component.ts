import { DatePipe } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    inject,
    input,
    output,
    signal,
    untracked,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import type { libraryDiskSummary } from '@iptvnator/portal/downloads/feature';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    CATALOG_LIST_SEARCH,
    RecentSearchesService,
} from '@iptvnator/portal/shared/util';
import {
    checkWaitedSearches,
    type WaitedSearch,
    WaitedSearchesService,
} from '@iptvnator/portal/shared/data-access';
import {
    XTREAM_DATA_SOURCE,
    XtreamHiddenTitlesService,
} from '@iptvnator/portal/xtream/data-access';
import {
    DownloadsService,
    injectTranslationTick,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    categoryLanguageShown,
    titleDisplay,
} from '@iptvnator/shared/interfaces';
import { onWallClock } from '@iptvnator/shared/epg';
import { applyChannelNameStrip } from '@iptvnator/shared/m3u-utils';
import { LogoLoadedDirective } from '@iptvnator/pipes';
import { PosterTwins } from '@iptvnator/ui/components';
import { touchPhone } from '@iptvnator/workspace/shell/util';
import {
    DashboardDataService,
    type DashboardFavoriteItem,
    type GlobalRecentItem,
    injectDashboardCategoryNames,
    injectDashboardTitleCountries,
} from '@iptvnator/workspace/dashboard/data-access';
import {
    BEFORE_TYPING,
    buildSearchDoors,
    buildSearchResumeRow,
    isResumableRecentItem,
    playbackPositionsReloadKey,
    SEARCH_RESUME_LIMIT,
    type SearchDoor,
    type SearchResumeRow,
} from './search-before-typing.model';
import {
    buildTonightRows,
    type TonightChannel,
    type TonightRow,
} from './tonight-on-favorites.model';
import {
    tonightChannelId,
    TonightOnFavoritesService,
} from './tonight-on-favorites.service';
import { WAIT_KEYS, waitedSearchRun } from '../xtream-waited-arrivals';

/** « dans 2 h » moves on while the page stays open. */
const MINUTE_MS = 60_000;

interface TonightLine extends TonightRow {
    readonly link: readonly string[];
    readonly state: ReturnType<
        DashboardDataService['getGlobalFavoriteNavigationState']
    >;
}

const NO_BREAK_SPACE = ' ';

/**
 * 3R-TEL-RECHERCHE (Hugo, 8 Dec 2026 at 02:59: « Le 3, fais le A. Je veux
 * toujours pas de guide sur le téléphone. »): on a phone held upright the
 * channels' door names the live alone, « Chaînes — le direct », its line
 * « chez ton fournisseur » as Films' and Séries'. It already opens the
 * account's Direct (`LIVE_SECTION`), never the Guide: the link stays.
 */
function phoneDoor(door: SearchDoor): SearchDoor {
    return door.key === 'live'
        ? {
              ...door,
              title: { key: `${BEFORE_TYPING}.DOOR_LIVE_PHONE` },
              meta: { key: `${BEFORE_TYPING}.DOOR_PROVIDER` },
          }
        : door;
}

interface ResumeLine extends SearchResumeRow {
    /** « FR » framed on the poster, as on the Accueil's « Reprendre » card. */
    readonly language: string | null;
    readonly link: readonly string[];
    readonly state: ReturnType<
        DashboardDataService['getRecentItemDetailNavigationState']
    >;
}

/**
 * The Search page with nothing typed (Idée 3 « Avant même de taper »,
 * validated by Hugo on 17 Nov 2026 at 13:22; `recherche.html:103-159`): the
 * last searches as pills, what was begun (the Accueil's « Reprendre »), what
 * starts tonight on the favourite channels, and one door per family.
 * Everything but the last searches comes from what the app already has: the
 * Accueil's history, positions and favourite channels, their guides, the
 * active account the bar reads, the Bibliothèque's files.
 */
@Component({
    selector: 'app-search-before-typing',
    imports: [
        DatePipe,
        LogoLoadedDirective,
        MatIcon,
        RouterLink,
        TranslatePipe,
    ],
    templateUrl: './search-before-typing.component.html',
    // The phone held upright's sheet, after the PC's, which stays as it is.
    styleUrls: [
        './search-before-typing.component.scss',
        './search-before-typing-phone.scss',
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SearchBeforeTypingComponent {
    /** A last search clicked: the page types it in its field. */
    readonly relaunch = output<string>();
    /**
     * C218 a: on the account's search page, the field is the bar's loupe,
     * lent by the shell (`CATALOG_LIST_SEARCH`, the same pause and `q`); a
     * last search clicked is typed there, as if typed by hand.
     */
    readonly typesInBar = input(false);
    private readonly listSearch = inject(CATALOG_LIST_SEARCH);

    protected readonly recent = inject(RecentSearchesService);
    private readonly data = inject(DashboardDataService);
    private readonly playlistContext = inject(PlaylistContextFacade);
    private readonly downloads = inject(DownloadsService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly tonightGuides = inject(TonightOnFavoritesService);
    private readonly twins = inject(PosterTwins);
    /** « Supprimer le préfixe du pays », which Direct's names follow. */
    private readonly settings = inject(SettingsStore);
    /** D798: a film's or a series' account, for its closing country. */
    private readonly titleCountries = injectDashboardTitleCountries(this.data);
    /** D1202: a film's or a series' category, for the language it names. */
    private readonly categoryName = injectDashboardCategoryNames(this.data);
    protected readonly keys = BEFORE_TYPING;
    /** A phone held upright: its sheet, and its channels' door. */
    private readonly phone = touchPhone();

    /** The favourite channels' guides around tonight, once read. */
    private readonly tonightChannels = signal<TonightChannel[]>([]);
    /** The reader's clock, a tick a minute: « dans 2 h » stays true. */
    private readonly now = signal(Date.now());
    /**
     * The Bibliothèque's own count, which comes with its page's code: loaded
     * on demand, so the Search shows before it (the « Sur le disque » door
     * keeps its line meanwhile).
     */
    private readonly summarizeDisk = signal<typeof libraryDiskSummary | null>(
        null
    );

    /**
     * « Ce soir à la télé, de tes favoris » (mock-up lines 140-147): three
     * programmes at most, the soonest first; a click opens the channel as
     * the Accueil's favourite card does.
     */
    protected readonly tonight = computed<TonightLine[]>(() => {
        const favourites = new Map<string, DashboardFavoriteItem>(
            this.data
                .globalFavoriteLiveItems()
                .map((item) => [tonightChannelId(item), item])
        );
        // R3-noms-ce-soir: the country head off when Réglages ask it, as on
        // Direct's list (`channel-list-item`, `displayName`); the letters stay
        // those of the name without its frames, as there.
        const strip = this.settings.stripCountryPrefix?.();
        // A loop, not flatMap: the app is built against ES2018.
        const lines: TonightLine[] = [];
        for (const row of buildTonightRows(
            this.tonightChannels(),
            this.now(),
            this.tonightGuides.offsetMinutes()
        )) {
            const item = favourites.get(row.channelId);
            if (item) {
                lines.push({
                    ...row,
                    channel: applyChannelNameStrip(row.channel, strip),
                    link: this.data.getGlobalFavoriteLink(item),
                    state: this.data.getGlobalFavoriteNavigationState(item),
                });
            }
        }
        return lines;
    });

    protected readonly resume = computed<ResumeLine[]>(() =>
        this.data
            .continueWatchingItems()
            .filter(isResumableRecentItem)
            .slice(0, SEARCH_RESUME_LIMIT)
            .map((item: GlobalRecentItem) => ({
                ...buildSearchResumeRow(
                    item,
                    this.data.getPlaybackPositionForItem(item)
                ),
                // Asked as its card and the sheet the line opens ask it.
                posterUrl: this.twins.cardAddresses(item.poster_url)[0] ?? null,
                // R3-noms-reprendre (seen on 30 Nov 2026 at 01:14: « FR -
                // Claws (2017) (US) · S1 E3 »): the name the Accueil's
                // « Reprendre » card writes (`cardTitle`, `cardLanguage`) —
                // its language head off and framed on the poster, its year
                // kept, its closing country only where its account needs it.
                title: titleDisplay(
                    item.title,
                    this.titleCountries(item.playlist_id, item.type)
                ).cardName,
                language:
                    titleDisplay(item.title).language ??
                    categoryLanguageShown(this.categoryName(item)),
                link: this.data.getRecentItemLink(item),
                // The Accueil's click: the title's page, never a playback
                // started behind the user's back (#1441).
                state: this.data.getRecentItemDetailNavigationState(item),
            }))
    );

    protected readonly doors = computed(() => {
        this.languageTick();
        const playlist = this.playlistContext.activePlaylist();
        const provider = this.playlistContext.activeProvider();
        const supportsDownloads = this.runtime.supportsDownloads;
        const language =
            this.translate.currentLang || this.translate.defaultLang || 'fr';
        const summarize = this.summarizeDisk();
        const disk = !supportsDownloads
            ? null
            : summarize
              ? summarize(this.downloads.downloads(), language)
              : 'reading';
        const doors = buildSearchDoors({
            account:
                playlist?._id && provider
                    ? { provider, playlistId: playlist._id }
                    : null,
            supportsDownloads,
            disk,
            diskSize:
                disk && disk !== 'reading'
                    ? disk.sizeValue +
                      NO_BREAK_SPACE +
                      this.translate.instant(disk.sizeUnitKey)
                    : '',
        });
        return this.phone() ? doors.map(phoneDoor) : doors;
    });

    /**
     * Idea 15 « Tu attends » (the old app's, `recherche.md:89-98`): the
     * account's waited searches, the newest first; one that arrived wears
     * « Arrivé » and the title found.
     */
    protected readonly waitKeys = WAIT_KEYS;
    protected readonly waited = inject(WaitedSearchesService);
    protected readonly waitedLines = computed(() => {
        const id = this.playlistContext.activePlaylist()?._id;
        return id
            ? this.waited.searches().filter((item) => item.playlistId === id)
            : [];
    });

    /** « depuis le 17 nov. »: the day in the app's language, short. */
    protected waitedSince(search: WaitedSearch): string {
        this.languageTick();
        const language =
            this.translate.currentLang || this.translate.defaultLang || 'fr';
        return new Intl.DateTimeFormat(language, {
            day: 'numeric',
            month: 'short',
        }).format(search.since);
    }

    /** A waited line clicked: its search again; an arrival is then seen. */
    protected openWaited(search: WaitedSearch): void {
        if (search.arrived) this.waited.markSeen([search]);
        this.relaunchSearch(search.term);
    }

    /** A last search clicked: typed again, in the page's field or the bar's. */
    protected relaunchSearch(term: string): void {
        if (this.typesInBar() && this.listSearch) {
            this.listSearch.input(term);
            return;
        }
        this.relaunch.emit(term);
    }

    constructor() {
        // As the Accueil on its way in: the history and the positions it
        // shows may have changed while another page was open.
        void this.data.reloadGlobalRecentItems();
        const positionsKey = computed(() =>
            playbackPositionsReloadKey(this.data.globalRecentVodItems())
        );
        if (this.runtime.supportsDownloads) {
            void import('@iptvnator/portal/downloads/feature').then((library) =>
                this.summarizeDisk.set(library.libraryDiskSummary)
            );
        }
        effect(() => {
            positionsKey();
            untracked(() => void this.data.reloadPlaybackPositions());
        });

        // The favourite channels, as the Accueil's « En direct » reads them;
        // each change reads their guides again (kept five minutes). What was
        // last read of the evening is there meanwhile, from the first picture
        // (5-RECHERCHE-CE-SOIR-REVENUE-VIDE-F3).
        void this.data.reloadGlobalFavorites();
        let reading = 0;
        effect(() => {
            const favourites = this.data.globalFavoriteLiveItems();
            const ticket = ++reading;
            untracked(() => {
                if (this.tonightChannels().length === 0) {
                    this.tonightChannels.set(
                        this.tonightGuides.known(favourites)
                    );
                }
                void this.tonightGuides.load(favourites).then((channels) => {
                    if (ticket === reading) {
                        this.tonightChannels.set(channels);
                    }
                });
            });
        });
        inject(DestroyRef).onDestroy(
            onWallClock(MINUTE_MS, () => this.now.set(Date.now()))
        );

        // Idea 15: the search opened, the account's waited searches run
        // again (the old app's « ouverture de la Recherche ») — on the PC,
        // where the catalog lives in its database.
        const source = inject(XTREAM_DATA_SOURCE, { optional: true });
        if (source && this.runtime.supportsXtreamSqliteDataSource) {
            const run = waitedSearchRun(
                source,
                inject(XtreamHiddenTitlesService)
            );
            effect(() => {
                const id = this.playlistContext.activePlaylist()?._id;
                if (!id) return;
                untracked(
                    () =>
                        void checkWaitedSearches(this.waited, id, run).catch(
                            () => undefined
                        )
                );
            });
        }
    }
}
