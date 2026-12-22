import {
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    TemplateRef,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIcon } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltip } from '@angular/material/tooltip';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { TranslatePipe } from '@ngx-translate/core';
import { inGridTitleIds } from './grid-title-ids';
import { auroraIconHtml } from '@iptvnator/ui/icons';
import { applyChannelNameStrip } from '@iptvnator/shared/m3u-utils';
import {
    channelNameWithoutFrames,
    EpgProgram,
    readProviderRating,
} from '@iptvnator/shared/interfaces';
import { getProgramTimeMs } from '@iptvnator/ui/epg';
import {
    PortalSeriesBadge,
    PortalWatchState,
    getXtreamCatchupDays,
    isXtreamCatchupAvailable,
} from '@iptvnator/portal/shared/util';
import { SettingsStore, TmdbCardPostersService } from '@iptvnator/services';
import { PosterFlight, PosterTwins } from '@iptvnator/ui/components';
import {
    ProgressCapsuleComponent,
    SheetPrefetchDirective,
    WatchedBadgeComponent,
} from '@iptvnator/ui/components';
import { CoverTitlesService } from '../../cover-titles/cover-titles.service';
import { PlaylistErrorViewComponent } from '../playlist-error-view/playlist-error-view.component';
import { GridPosterArtwork, tmdbPosterOf } from './grid-poster-artwork';
import {
    createGridCardLabelReader,
    gridCardBadge,
    GridCardLabels,
    gridCardName,
    gridCardQualityClass,
    gridCardTooltip,
} from './grid-card-labels';
import { createGridCardCountries } from './grid-card-countries';
import { createGridChannelTiles } from './grid-channel-tiles';
import { gridFlightKey, gridPaintedPoster } from './grid-poster-flight';
import { watchGridVisibleItems } from './grid-visible-items';
import { createGridWindow } from './grid-window.controller';
import { LogoLoadedDirective } from './logo-loaded.directive';
import { PosterDrawnDirective } from './poster-drawn.directive';

export interface GridListItem {
    id?: number | string;
    is_series?: number | string | boolean;
    xtream_id?: number | string;
    series_id?: number | string;
    stream_id?: number | string;
    category_id?: number | string;
    poster_url?: string;
    cover?: string;
    stream_icon?: string;
    title?: string;
    o_name?: string;
    name?: string;
    rating?: string | number;
    rating_imdb?: string | number;
    progress?: number;
    epgProgram?: EpgProgram;
    epgProgress?: number;
    watchState?: PortalWatchState;
    seriesBadge?: PortalSeriesBadge | null;
    tv_archive?: number | string | null;
    tv_archive_duration?: number | string | null;
    [key: string]: unknown;
}

/**
 * A card's menu asked for (C73 B): right click, or the menu key, whose event
 * has no pointer — then the middle of the card. The page decides whether a
 * menu opens there (and so whether the native one is kept).
 */
export interface GridCardMenuRequest {
    readonly item: GridListItem;
    readonly clientX: number;
    readonly clientY: number;
    readonly event: MouseEvent;
}

/** The programme on air on a live tile (C88 A), and how far it has run (%). */
export interface GridTileProgram {
    readonly program: EpgProgram;
    readonly progress?: number | null;
}

/**
 * Card rating badge text. Provider stand-ins (`"N/A"`, `"-"`) and an unrated
 * zero read as no rating — see `readProviderRating` — so the badge is hidden
 * and {@link resolveGridRating} can reach the generic `rating` behind them.
 */
export function formatGridRating(value: unknown): string | undefined {
    const text = readProviderRating(value);
    if (text === undefined) {
        return undefined;
    }

    const numericRating = Number.parseFloat(text);
    return Number.isFinite(numericRating) ? numericRating.toFixed(1) : text;
}

export function resolveGridRating(
    item: Pick<GridListItem, 'rating' | 'rating_imdb'>
): string | undefined {
    return formatGridRating(item.rating_imdb) ?? formatGridRating(item.rating);
}

/**
 * A 6 a: Direct's tiles whose logo loads at once, the others staying lazy.
 * Counted in the app on 28 Nov 2026, Direct's first screen shows 15 tiles in
 * the 1280×720 startup window and 40 in a maximised 1920×1080 one (1920×1009
 * inside).
 */
export const EAGER_TILE_LOGOS = 15;

const BLANK_ARTWORK_URL_PATTERN =
    /(^|\/)blank-icon\.(?:png|jpe?g|webp|gif|svg)(?:[?#].*)?$/i;

function normalizeArtworkUrl(value: string | undefined): string | undefined {
    const trimmed = value?.trim();

    if (!trimmed || BLANK_ARTWORK_URL_PATTERN.test(trimmed)) {
        return undefined;
    }

    return trimmed;
}

@Component({
    selector: 'app-grid-list',
    templateUrl: './grid-list.component.html',
    styleUrls: [
        './grid-list.component.scss',
        './grid-list-aurora.scss',
        './grid-list-tiles.scss',
        './grid-list-rows.scss',
    ],
    imports: [
        DatePipe,
        NgTemplateOutlet,
        TranslatePipe,
        PlaylistErrorViewComponent,
        LogoLoadedDirective,
        PosterDrawnDirective,
        MatButtonModule,
        MatCardModule,
        MatIcon,
        MatProgressSpinnerModule,
        MatTooltip,
        ProgressCapsuleComponent,
        SheetPrefetchDirective,
        WatchedBadgeComponent,
    ],
    host: {
        '[class.grid-list--posters-only]': 'postersOnly()',
        '[class.grid-list--windowed]': 'gridWindow.enabled',
        '[class.grid-list--logos]': "variant() === 'logo'",
        '[class.grid-list--aurora]': 'auroraCards()',
        '[class.grid-list--tiles]': 'tiles()',
        '[class.grid-list--rows]': 'rows()',
        '[class.grid-list--channel-rows]': 'channelRows()',
        '[class.grid-list--favorites]': 'favoriteIds() !== null',
        '[attr.aria-busy]': 'isLoading()',
    },
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GridListComponent {
    private readonly host: HTMLElement = inject(ElementRef).nativeElement;
    /** The card's picture, and what broke (C160 b: its TMDB twin). */
    protected readonly artwork = new GridPosterArtwork(inject(PosterTwins));
    protected readonly eagerTileLogos = EAGER_TILE_LOGOS;
    private readonly settingsStore = inject(SettingsStore);
    private readonly tmdbPosters = inject(TmdbCardPostersService);
    private readonly coverTitles = inject(CoverTitlesService);
    private readonly sanitizer = inject(DomSanitizer);

    /*
     * The registry's drawings for the cards' plain `.mat-icon` spans (R1: no
     * MatIcon per card), read once: they drew the Material Icons font's
     * ligature until C99 A took the font out.
     */
    protected readonly starIcon = this.icon('star');
    protected readonly starBorderIcon = this.icon('star_border');
    protected readonly chevronIcon = this.icon('chevron_right');
    protected readonly placeholderIcon = computed(() =>
        this.icon(this.getPlaceholderIcon())
    );

    private icon(materialName: string): SafeHtml | null {
        return auroraIconHtml(this.sanitizer, materialName);
    }

    readonly refinementActive = input(false);
    /** What an emptied refinement says, and its button. */
    readonly refinementEmptyKey = input('WORKSPACE.REFINE_HIDE_WATCHED_EMPTY');
    readonly refinementClearKey = input('WORKSPACE.REFINE_WATCH_RESET');
    /** What an empty list shows instead of IPTVnator's own message. */
    readonly emptyTemplate = input<TemplateRef<unknown> | null>(null);
    readonly sourceHasMore = input(false);
    readonly loadMorePaused = input(false);
    readonly continueLoading = output<void>();
    readonly clearRefinement = output<void>();
    readonly items = input<GridListItem[]>([]);
    readonly isLoading = input<boolean>(false);
    readonly showEpg = input(false);
    readonly epgLoading = input(false);
    /**
     * C88 A: Direct's tiles, the programme on air per `String(xtream_id)`.
     * Null (every other grid) asks for nothing: no programme drawn from it,
     * and no {@link visibleItemsChange}.
     */
    readonly tilePrograms = input<ReadonlyMap<string, GridTileProgram> | null>(
        null
    );
    /**
     * R4: Direct hears its tiles on screen even without the guide (its
     * background sweep asks them first). False: as before, only with
     * {@link tilePrograms}.
     */
    readonly reportVisible = input(false);
    // Before its output: on destroy it still reports an empty slice.
    protected readonly visibleItems = watchGridVisibleItems(
        this.items,
        () => this.tilePrograms() !== null || this.reportVisible(),
        (visible, ahead) => {
            this.visibleItemsChange.emit(visible);
            this.aheadItemsChange.emit(ahead);
        },
        // A view or a size changes which channels are on screen, the
        // grid's box unchanged: the rows show other ones than the tiles.
        () => [this.listRows(), this.settingsStore.coverSize?.()]
    );
    /** The items on screen once the grid is still (C88 A); `[]` when it goes. */
    readonly visibleItemsChange = output<readonly GridListItem[]>();
    /**
     * 3R-T1, C232 a′ and C248 b: one screen of items after those on screen,
     * 50 at most (`gridAheadCount`), told with them — Direct's checker asks
     * them next.
     */
    readonly aheadItemsChange = output<readonly GridListItem[]>();
    protected tileProgramOf(item: GridListItem): GridTileProgram | null {
        const id = item.xtream_id;
        return id == null
            ? null
            : (this.tilePrograms()?.get(String(id)) ?? null);
    }
    readonly activateOnDoubleClick = input(false);
    /** True while an infinite-scroll append is in flight (tail spinner). */
    readonly isAppending = input<boolean>(false);
    /** True when the latest append failed; renders the retry tail. */
    readonly appendError = input<boolean>(false);
    readonly searchTerm = input<string>('');
    readonly itemClicked = output<GridListItem>();
    /**
     * C145 d2: a film or series card the pointer or the keyboard frame rests
     * on for 0.15 s (`urgent` once its main button is down): its sheet can be
     * fetched before the click. Never for channels.
     */
    readonly itemPrefetch = output<{ item: GridListItem; urgent: boolean }>();
    readonly retryLoadMore = output<void>();
    /** TV shell only: renders the rows around the viewport, see grid-window.ts. */
    protected readonly gridWindow = createGridWindow(
        this.items,
        this.isLoading
    );

    readonly variant = input<'poster' | 'logo'>('poster');
    readonly type = input<'vod' | 'series' | 'live' | string>('');
    /**
     * The old Aurora's Films cards (T7a F5, `films.md` § 3, § 6.2): « NOUVEAU »
     * or « VU », the quality tags and the language on the poster, its lift
     * and veil on hover, the name on the left. Set by the Films showcase
     * only: every other grid keeps IPTVnator's cards.
     */
    readonly auroraCards = input(false);
    /**
     * The old Aurora's live tiles (T12, `direct.md` § 2): 78px wide cards,
     * the logo (or the channel's initials) on the left, then the framed
     * country, the number and the name. Set by the live grid only.
     */
    readonly auroraTiles = input(false);
    /**
     * The old list view: one row per title on the Films and Series cards
     * (C61 2 B; `films.md` § 4, § 6 bis), one row per channel on Direct's
     * (`direct.md` § 1 « La vue liste »). Every other grid keeps its cards.
     */
    readonly listRows = input(false);
    protected readonly rows = computed(
        () => (this.auroraCards() || this.auroraTiles()) && this.listRows()
    );
    /** Direct's tiles, on its grid view. */
    protected readonly tiles = computed(
        () => this.auroraTiles() && !this.listRows()
    );
    /** Direct's rows, on its list view. */
    protected readonly channelRows = computed(
        () => this.auroraTiles() && this.listRows()
    );
    /**
     * The account's names (D798, `trailing-country.util.ts` of
     * `@iptvnator/shared/interfaces`) — on Direct its channels, on Films and
     * Series its films or series: the country at the end of a tile's, a
     * row's or a card's name is written only where it tells two of them
     * apart, in full in `countryLanguage`. Empty until the account is read:
     * every country leaves, as the old app until its list came. Null (every
     * other grid): the names stay as the provider wrote them.
     */
    readonly countryScope = input<readonly object[] | null>(null);
    readonly countryLanguage = input('en');
    /** Direct's tiles and rows: their name, their « 4K », and the words a voice user says. */
    protected readonly channelTiles = createGridChannelTiles(
        this.countryScope,
        this.countryLanguage,
        () => this.categoryNames()
    );
    /** The old cards' names: the account's set and the language, or null. */
    private readonly cardCountries = createGridCardCountries(
        this.countryScope,
        this.countryLanguage,
        this.auroraCards
    );
    /**
     * The old card's star (C68 A; `films.md` § 7, `.favBtn`): the grid ids
     * (`String(xtream_id)`) of the favourites. Null draws no star — until the
     * provider has read them, and on every grid that gives none.
     */
    readonly favoriteIds = input<ReadonlySet<string> | null>(null);
    /** A card's star was pressed; the card itself does not open. */
    readonly favoriteToggled = output<GridListItem>();
    protected favoriteIdOf(item: GridListItem): string | null {
        const id = item.xtream_id;
        return this.favoriteIds() && id != null && id !== ''
            ? String(id)
            : null;
    }
    protected onFavoriteClick(event: Event, item: GridListItem): void {
        event.stopPropagation();
        this.favoriteToggled.emit(item);
    }
    /**
     * The hint of a watched film's « ✓ VU » (films.md:477, S2-13): the right
     * click is named only by a page whose card menu takes the mark off;
     * elsewhere, the plain sentence.
     */
    readonly seenHintKey = input('WORKSPACE.SEEN_BADGE.HINT');
    /**
     * C72 A, C103 A: the ids of the titles known to answer without a byte,
     * as their muted list keeps them (`mutedTitleIdOf`): the provider id,
     * else a series' own id, else the stream's. A card keeps its place, its
     * poster faded (the old `.mediaCard.muet .poster`); a channel's tile its
     * logo faded under the old « ⚠ »; null fades nothing.
     */
    readonly mutedIds = input<ReadonlySet<string> | null>(null);
    protected isMuted(item: GridListItem): boolean {
        return this.inTitleIds(this.mutedIds(), item);
    }
    /**
     * 3R-T1, C232 a′ (Hugo, 30 Nov 2026 at 17:50): Direct's channels not asked
     * of late — a grey hourglass where the ⚠ would be, until the checker has
     * asked them. Null (every other grid) marks nothing.
     */
    readonly uncheckedIds = input<ReadonlySet<string> | null>(null);
    /** The mark's drawing, read once for every tile (R1: no MatIcon per card). */
    protected readonly uncheckedIcon = this.icon('hourglass_top');
    /**
     * 3R-SONDE-ATTENTE-VISIBLE: Direct's channel whose start waits on
     * « Compte plein », kept as `mutedIds` keeps them — a spinner on its
     * logo (after 300 ms, by CSS), the card busy. Null marks nothing.
     */
    readonly startingIds = input<ReadonlySet<string> | null>(null);
    /**
     * Idée 22, C106 A: the ids whose sheet was opened on this account
     * (`OpenedSheetsService`), kept as `mutedIds` keeps them: those cards
     * drop « NOUVEAU ». Null keeps it on every new title, as before.
     */
    readonly openedIds = input<ReadonlySet<string> | null>(null);
    /**
     * Whether `item` is in `ids` ({@link inGridTitleIds}); the template reads
     * `uncheckedIds` and `startingIds` with it (max-lines: no method each).
     */
    protected inTitleIds(ids: ReadonlySet<string> | null, item: GridListItem) {
        return inGridTitleIds(ids, item, this.type());
    }
    /**
     * The page's category names, by `String(category_id)`, as the provider
     * writes them: a card whose title names no language takes the one its
     * category names (the old card, `MediaCard.tsx:80`). Null: the prefix
     * alone, as before.
     */
    readonly categoryNames = input<ReadonlyMap<string, string> | null>(null);
    /** The old cards' labels, kept per card ({@link createGridCardLabelReader}). */
    protected readonly cardLabels = createGridCardLabelReader<GridListItem>(
        this.cardCountries,
        this.categoryNames,
        (item) => this.inTitleIds(this.openedIds(), item)
    );
    protected readonly qualityClass = gridCardQualityClass;
    protected readonly cardBadgeOf = gridCardBadge;
    protected readonly cardTooltip = gridCardTooltip;
    /** A card's name: what it shows, the title first ({@link gridCardName}). */
    protected cardLabel(
        title: string,
        labels: GridCardLabels | null,
        badge: string | null,
        rating: string | undefined
    ): string {
        return gridCardName(title, labels, badge, rating, this.postersOnly());
    }
    programDisplayMs(value: string, timestamp?: number | null): number {
        return getProgramTimeMs(
            value,
            timestamp,
            this.settingsStore.resolvedEpgOffsetMinutes()
        );
    }
    protected readonly resolveRating = resolveGridRating;
    protected readonly ratingLabelKey = (item: GridListItem): string =>
        formatGridRating(item.rating_imdb)
            ? 'XTREAM.IMDB_RATING'
            : 'XTREAM.RATING';
    protected readonly resolvePoster = (
        item: GridListItem
    ): string | undefined =>
        normalizeArtworkUrl(item.poster_url) ??
        normalizeArtworkUrl(item.cover) ??
        normalizeArtworkUrl(item.stream_icon);
    /**
     * The address a card draws (C160 b): its poster's own, then its TMDB
     * twin; then (C161 c) the poster TMDB gave the French-names pass, asked
     * only once both broke; none once every one broke. A logo keeps its one
     * address.
     */
    protected readonly shownPoster = (item: GridListItem) =>
        this.artwork.shown(
            this.resolvePoster(item),
            this.usesArtworkPlaceholder(),
            () => tmdbPosterOf(this.tmdbPosters, item, this.type())
        );
    protected readonly hasActiveSearch = computed(
        () => (this.searchTerm() ?? '').trim().length > 0
    );
    /** Prefix stripping applies to channel grids only, never VOD/series. */
    protected readonly isLiveGrid = computed(() =>
        ['live', 'itv'].includes(this.type())
    );
    /**
     * Posters-only wall (`Settings.showCoverTitles === false`) applies to
     * VOD/series covers only: channel logos are too often missing or
     * generic to identify a channel without its name. A grid filtered by
     * an in-section search keeps its titles too — those results are
     * identified by the name the user just typed.
     */
    protected readonly postersOnly = computed(
        () =>
            this.coverTitles.postersOnly() &&
            !this.isLiveGrid() &&
            this.variant() !== 'logo' &&
            !this.hasActiveSearch()
    );
    protected readonly catchupDays = getXtreamCatchupDays;
    /** Catch-up badge is live-grid only; VOD/series rows never carry it. */
    protected showCatchupBadge(item: GridListItem): boolean {
        return this.isLiveGrid() && isXtreamCatchupAvailable(item);
    }
    protected catchupLabelKey(item: GridListItem): string {
        return getXtreamCatchupDays(item) > 0
            ? 'CHANNELS.CATCHUP_AVAILABLE_DAYS'
            : 'CHANNELS.CATCHUP_AVAILABLE';
    }
    protected readonly channelTitle = (item: GridListItem): string => {
        const raw = item.title ?? item.o_name ?? item.name ?? '';
        // A channel's name without its frames (idea 7, C104 A); a film's
        // title as it is.
        const live = this.isLiveGrid();
        const stripped = applyChannelNameStrip(
            live ? channelNameWithoutFrames(raw) : raw,
            live && this.settingsStore.stripCountryPrefix?.()
        );
        // Empty: the template shows the translated "Untitled" label.
        return stripped;
    };

    // The old `Skeleton`'s 18 cards (communs.md C9, `common.tsx:652`; S2-13).
    readonly skeletonRows = computed(() =>
        Array.from({ length: 18 }, (_, index) => index)
    );

    restoreScrollPosition(top: number): void {
        this.host.scrollTo({ top });
        this.gridWindow.synchronize();
    }

    protected shouldRenderArtworkPlaceholder(
        poster: string | undefined
    ): boolean {
        return (
            this.usesArtworkPlaceholder() &&
            (!poster || this.artwork.hasFailed(poster))
        );
    }

    protected getPlaceholderIcon(): string {
        switch (this.type()) {
            case 'live':
                return 'live_tv';
            case 'series':
                return 'tv';
            default:
                return 'movie';
        }
    }

    protected onItemClick(item: GridListItem, event: MouseEvent): void {
        if (!this.activateOnDoubleClick() || event.detail === 0)
            this.open(item, event);
    }

    private readonly posterFlight = inject(PosterFlight);
    protected readonly flightKey = gridFlightKey;
    /**
     * D604 without its flight (C150 c): a film card hands the sheet it opens
     * the poster it painted, shown there from the sheet's first frame.
     */
    protected open(item: GridListItem, event: Event): void {
        const card = event.currentTarget as HTMLElement | null;
        const poster = card?.hasAttribute('data-poster-flight')
            ? card.querySelector('.card-thumbnail-container')
            : null;
        if (poster) this.posterFlight.handOver(gridPaintedPoster(poster));
        this.itemClicked.emit(item);
    }

    /** C73 B: which card's menu, and where (see {@link GridCardMenuRequest}). */
    readonly cardMenuRequested = output<GridCardMenuRequest>();
    protected onCardContextMenu(event: MouseEvent, item: GridListItem): void {
        let { clientX, clientY } = event;
        if (!clientX && !clientY) {
            const card = (
                event.currentTarget as HTMLElement
            ).getBoundingClientRect();
            clientX = card.left + card.width / 2;
            clientY = card.top + card.height / 2;
        }
        this.cardMenuRequested.emit({ item, clientX, clientY, event });
    }

    protected onItemDoubleClick(item: GridListItem, event: Event): void {
        if (this.activateOnDoubleClick()) this.open(item, event);
    }

    /** Space activates like a click but must not scroll the grid. */
    protected onSpaceKey(event: Event, item: GridListItem): void {
        event.preventDefault();
        this.open(item, event);
    }

    private usesArtworkPlaceholder(): boolean {
        return this.variant() === 'logo' || this.type() === 'live';
    }
}
