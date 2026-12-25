import {
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    TemplateRef,
    computed,
    inject,
    input,
    output,
    untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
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
} from '@iptvnator/shared/interfaces';
import {
    getXtreamCatchupDays,
    isXtreamCatchupAvailable,
} from '@iptvnator/portal/shared/util';
import { SettingsStore, TmdbCardPostersService } from '@iptvnator/services';
import { LogoLoadedDirective } from '@iptvnator/pipes';
import {
    keepPictures,
    keepScrollThroughDetour,
    PosterFlight,
    PosterTwins,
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
import { formatGridRating, resolveGridRating } from './grid-card-rating';
import { createGridChannelTiles } from './grid-channel-tiles';
import { gridFlightKey, gridPaintedPoster } from './grid-poster-flight';
import { revealGridCard } from './grid-top-title';
import { createGridTopTitleKeeper } from './grid-top-title-keeper';
import { createGridFirstScreen } from './grid-first-screen';
import type { GridChannelVersionOf } from './grid-channel-tiles';
import type { GridListItem } from './grid-list-item';
import { watchGridVisibleItems } from './grid-visible-items';
import { measureGridCards } from './grid-measured-cards';
import { createGridRows } from './grid-near-rows.controller';
import { PosterDrawnDirective } from './poster-drawn.directive';

export type { GridListItem } from './grid-list-item';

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
        // On a phone held upright: Films' cards (T-CATALOGUE-B), then
        // Direct's channels (T-TEL-CHAINES), last.
        './grid-list-phone.scss',
        './grid-list-channels-phone.scss',
    ],
    imports: [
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
        '[class.grid-list--near-rows]': 'gridWindow.near()',
        '[class.grid-list--cards-measured]': 'cardsMeasured()',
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
    /**
     * C123 2 (Hugo, 24 Nov 2026: « deux oui »): a new cover size keeps the
     * title at the top where it was (`grid-top-title.ts`).
     */
    readonly topTitle = createGridTopTitleKeeper(
        this.host,
        () => this.gridWindow
    );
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
    protected readonly bookmarkIcon = this.icon('bookmark');
    protected readonly bookmarkBorderIcon = this.icon('bookmark_border');
    protected readonly chevronIcon = this.icon('chevron_right');
    protected readonly placeholderIcon = computed(() =>
        this.icon(this.getPlaceholderIcon())
    );

    private icon(materialName: string): SafeHtml | null {
        return auroraIconHtml(this.sanitizer, materialName);
    }

    /** What an empty list shows instead of IPTVnator's own message. */
    readonly emptyTemplate = input<TemplateRef<unknown> | null>(null);
    readonly items = input<GridListItem[]>([]);
    readonly isLoading = input<boolean>(false);
    /**
     * C88 A: Direct's tiles, the programme on air per `String(xtream_id)`.
     * Null (every other grid) asks for nothing: no programme drawn from it,
     * and no {@link visibleItemsChange}.
     */
    readonly tilePrograms = input<ReadonlyMap<string, GridTileProgram> | null>(
        null
    );
    /**
     * Idea 50: Direct's tiles, what a channel really sent when it was watched
     * here (« 1080p · 50 i/s »), by its `xtream_id`; null for one never
     * watched. Null (every other grid) says nothing.
     */
    readonly seenQuality = input<
        ((id: string | number | null | undefined) => string | null) | null
    >(null);
    /**
     * Told of the items a scroll is passing over, as they come. A function,
     * never an output: a page that listens is checked again at each row.
     */
    readonly tilesPassing = input<
        ((visible: readonly GridListItem[]) => void) | null
    >(null);
    // Before its output: on destroy it still reports an empty slice.
    protected readonly visibleItems = watchGridVisibleItems(
        this.items,
        () => this.tilePrograms() !== null,
        (visible) => this.visibleItemsChange.emit(visible),
        // A view or a size changes which channels are on screen, the
        // grid's box unchanged: the rows show other ones than the tiles.
        () => [this.listRows(), this.settingsStore.coverSize?.()],
        (visible) => untracked(() => this.tilesPassing()?.(visible))
    );
    /** The items on screen once the grid is still (C88 A); `[]` when it goes. */
    readonly visibleItemsChange = output<readonly GridListItem[]>();
    protected tileProgramOf(item: GridListItem): GridTileProgram | null {
        const id = item.xtream_id;
        return id == null
            ? null
            : (this.tilePrograms()?.get(String(id)) ?? null);
    }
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
    /**
     * Direct's own grid, its scroll container: the first list is drawn in two,
     * what the window holds, then the rest ({@link createGridFirstScreen}).
     */
    readonly firstScreenFirst = input(false);
    private readonly firstScreen = createGridFirstScreen(this.items, {
        active: () => this.firstScreenFirst() && !this.isLoading(),
        size: () => this.settingsStore.coverSize?.(),
        listRows: () => this.listRows(),
    });
    /** Some tiles are still to be drawn: no next page is asked for yet. */
    readonly filling = this.firstScreen.filling;
    /**
     * Films and Series, PC and phone: only the rows near the screen stay in
     * the page, each with its own height (`grid-near-rows.ts`).
     */
    readonly nearRows = input(false);
    /** The rows drawn: those, the TV shell's (`grid-window.ts`), or all. */
    protected readonly gridWindow = createGridRows(
        this.firstScreen.rendered,
        this.isLoading,
        this.nearRows
    );
    /**
     * « Nouveautés », whose page scrolls, never this grid: every card stays,
     * skipped off the screen at its own height (`grid-measured-cards.ts`).
     */
    readonly measuredCards = input(false);
    protected readonly cardsMeasured = measureGridCards(
        this.firstScreen.rendered,
        this.measuredCards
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
    /**
     * Idea 44: the version a channel's line shows, « FHD » — the button that
     * asks for its other ones ({@link versionMenuRequested}). Null (every
     * other grid), or null for a channel: no button.
     */
    readonly channelVersion = input<GridChannelVersionOf<GridListItem> | null>(
        null
    );
    readonly versionMenuRequested = output<{
        readonly item: GridListItem;
        readonly button: HTMLElement;
    }>();
    protected onVersionClick(event: Event, item: GridListItem): void {
        event.stopPropagation();
        const button = event.currentTarget as HTMLElement;
        this.versionMenuRequested.emit({ item, button });
    }
    /** Direct's tiles and rows: their name, their « 4K », and the words a voice user says. */
    protected readonly channelTiles = createGridChannelTiles(
        this.countryScope,
        this.countryLanguage,
        () => this.categoryNames(),
        this.channelVersion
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
    /**
     * Idea 122: the grid ids of the titles in one of his lists. Null draws no
     * bookmark; the others come with their star, never before it.
     */
    readonly listedIds = input<ReadonlySet<string> | null>(null);
    /** A card's bookmark was pressed; the card itself does not open. */
    readonly listRequested = output<GridListItem>();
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
    protected onListClick(event: Event, item: GridListItem): void {
        event.stopPropagation();
        this.listRequested.emit(item);
    }
    /**
     * The hint of a watched film's « ✓ VU » (films.md:477, S2-13): the right
     * click is named only by a page whose card menu takes the mark off;
     * elsewhere, the plain sentence.
     */
    readonly seenHintKey = input('WORKSPACE.SEEN_BADGE.HINT');
    /**
     * Favourites' channels gone from the provider's catalogue, by
     * `String(xtream_id)`, each with the key of the words that say so: the
     * tile keeps its place, its logo faded under the old « ⚠ ». Null (every
     * other grid) marks nothing: what a provider does not answer is never
     * marked (3R-ENLEVER-NE-REPONDENT-PAS, Hugo, 18 Dec 2026 at 23:19).
     */
    readonly unavailable = input<ReadonlyMap<string, string> | null>(null);
    protected unavailableKey(item: GridListItem): string | null {
        return this.unavailable()?.get(String(item.xtream_id)) ?? null;
    }
    /**
     * 3R-SONDE-ATTENTE-VISIBLE: Direct's channel whose start waits on
     * « Compte plein », by its id ({@link inGridTitleIds}) — a spinner on its
     * logo (after 300 ms, by CSS), the card busy. Null marks nothing.
     */
    readonly startingIds = input<ReadonlySet<string> | null>(null);
    /**
     * Idée 22, C106 A: the ids whose sheet was opened on this account
     * (`OpenedSheetsService`), read the same way: those cards
     * drop « NOUVEAU ». Null keeps it on every new title, as before.
     */
    readonly openedIds = input<ReadonlySet<string> | null>(null);
    /**
     * Whether `item` is in `ids` ({@link inGridTitleIds}); the template reads
     * `startingIds` with it.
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
        // Empty: the template shows the translated "Untitled" label.
        return applyChannelNameStrip(
            live ? channelNameWithoutFrames(raw) : raw,
            live && this.settingsStore.stripCountryPrefix?.()
        );
    };

    // The old `Skeleton`'s 18 cards (communs.md C9, `common.tsx:652`; S2-13).
    readonly skeletonRows = computed(() =>
        Array.from({ length: 18 }, (_, index) => index)
    );

    constructor() {
        // Back on this screen, its posters draw in the first frame.
        keepPictures(() => this.type() || 'cards');
        // The phone's channels, come back to beside the mini.
        keepScrollThroughDetour(this.host);
    }

    restoreScrollPosition(top: number): void {
        this.gridWindow.prepare(top);
        this.host.scrollTo({ top });
        this.gridWindow.synchronize();
    }

    /** The card focus came back to, whole in the view (`grid-top-title.ts`). */
    revealCard(card: HTMLElement): void {
        if (revealGridCard(this.host, card)) this.gridWindow.synchronize();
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

    /** Space activates like a click but must not scroll the grid. */
    protected onSpaceKey(event: Event, item: GridListItem): void {
        event.preventDefault();
        this.open(item, event);
    }

    private usesArtworkPlaceholder(): boolean {
        return this.variant() === 'logo' || this.type() === 'live';
    }
}
