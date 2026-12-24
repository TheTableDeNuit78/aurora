import { NgTemplateOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    ElementRef,
    input,
    linkedSignal,
    output,
    untracked,
    viewChild,
} from '@angular/core';
import type {
    CatalogShowcaseCommand,
    PortalChannelSortMode,
} from '@iptvnator/portal/shared/util';
import { phoneUpright } from '@iptvnator/ui/components';
import {
    GridListComponent,
    type GridListItem,
    type GridTileProgram,
} from '../components/grid-list/grid-list.component';
import { InfiniteScrollDirective } from '../directives/infinite-scroll.directive';
import { createLiveCatalogShowcase } from './live-catalog-showcase';
import { LiveListSearchComponent } from './live-list-search.component';
import { LivePageHeaderComponent } from './live-page-header.component';
import { LiveShowcaseToolbarComponent } from './live-showcase-toolbar.component';
import { createLiveTilesView, injectLiveLanguage } from './live-tiles-view';

/** The tiles drawn at first, and added each time the grid nears its end. */
const RENDER_CHUNK = 50;

/**
 * Direct while nothing plays, for the accounts that are not Xtream's (Hugo,
 * 19 Dec 2026 at 01:12 : « Poir tout les écrans que IPTVnator a soit fait les
 * supprimer, ou e les refaire ect »): the page Xtream's Direct shows
 * (`live-stream-layout.component.html`) — « Direct » and its counts, the
 * toolbar, the channels' tiles, the categories column beside them.
 *
 * The page that owns the channels searches and sorts them (`rows`), since its
 * player's « suivant » walks them in the same order; this one draws them.
 */
@Component({
    selector: 'app-live-tiles-page',
    imports: [
        GridListComponent,
        InfiniteScrollDirective,
        LiveListSearchComponent,
        LivePageHeaderComponent,
        LiveShowcaseToolbarComponent,
        NgTemplateOutlet,
    ],
    templateUrl: './live-tiles-page.component.html',
    // Two sheets, the phone's last, as Xtream's page.
    styleUrls: [
        './live-tiles-page.component.scss',
        './live-tiles-page-phone.scss',
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LiveTilesPageComponent<T extends object> {
    /** Every channel of the account: what the header counts. */
    readonly channels = input<readonly object[]>([]);
    /** The channels the grid shows, searched and sorted. */
    readonly rows = input<readonly T[]>([]);
    /** A channel as a tile reads it; a same function from one render to the next. */
    readonly tileOf = input.required<(row: T) => GridListItem>();
    readonly searchTerm = input('');
    /** No channel yet: the tiles' skeletons, no toolbar. */
    readonly loading = input(false);
    /** The channels with a guide; null where the account cannot tell. */
    readonly guideCount = input<number | null>(null);
    /** The account's favourite channels, counted by its page. */
    readonly favorites = input(0);
    readonly favoriteIds = input<ReadonlySet<string> | null>(null);
    readonly tilePrograms = input<ReadonlyMap<string, GridTileProgram> | null>(
        null
    );
    readonly sortMode = input<PortalChannelSortMode>('server');
    readonly sortModeChange = output<PortalChannelSortMode>();
    /** The toolbar's field; off where the bar's search filters the page itself. */
    readonly searchField = input(true);
    /** The account's own « Rafraîchir »; undefined: the one the shell lends. */
    readonly refreshCommand = input<CatalogShowcaseCommand | undefined>(
        undefined
    );
    /** What « Rafraîchir » says it does. */
    readonly refreshHint = input('WORKSPACE.SHOWCASE_TOOLBAR.REFRESH_TOOLTIP');
    /** Its own « Catégories »; undefined: the shell's; null: no button. */
    readonly categoriesCommand = input<
        CatalogShowcaseCommand | null | undefined
    >(undefined);
    /** The categories are folded: the page floats their way back. */
    readonly railFolded = input(false);
    /** The account has no categories column (an M3U playlist). */
    readonly columnless = input(false);
    /** The panels are hidden: the page floats their way back. */
    readonly panelsHidden = input(false);

    readonly channelActivated = output<T>();
    readonly favoriteToggled = output<T>();
    /** The channels drawn, on screen or not yet scrolled to. */
    readonly drawnRowsChange = output<readonly T[]>();
    /** The channels on screen, whose programmes are worth asking for. */
    readonly visibleRowsChange = output<readonly T[]>();
    /** Told of the channels a scroll is passing over (the grid's `tilesPassing`). */
    readonly rowsPassing = input<((rows: readonly T[]) => void) | null>(null);

    readonly phone = phoneUpright();
    readonly liveView = createLiveTilesView();
    readonly language = injectLiveLanguage();

    private readonly grid = viewChild(GridListComponent, {
        read: ElementRef<HTMLElement>,
    });
    private readonly lead = viewChild('lead', {
        read: ElementRef<HTMLElement>,
    });

    /** What opens the tiles at their top: a search, a sort, the view. */
    readonly topKey = computed(
        () => `${this.searchTerm()}|${this.sortMode()}|${this.liveView.view()}`
    );
    private readonly limit = linkedSignal({
        source: this.topKey,
        computation: () => RENDER_CHUNK,
    });
    /**
     * Each channel's tile, made once and only for the tiles drawn: the grid
     * tells a next page from a new list by the tiles it already had.
     */
    private readonly tiles = computed(() => {
        const tileOf = this.tileOf();
        const made = new WeakMap<T, GridListItem>();
        return (row: T): GridListItem => {
            const tile = made.get(row) ?? tileOf(row);
            made.set(row, tile);
            return tile;
        };
    });
    private readonly drawn = computed(() => {
        const tile = this.tiles();
        return new Map(
            this.rows()
                .slice(0, this.limit())
                .map((row) => [tile(row), row] as const)
        );
    });
    readonly items = computed(() => [...this.drawn().keys()]);
    readonly hasMore = computed(() => this.rows().length > this.limit());

    /** Last of the fields: it tells the shell as the page is created. */
    readonly showcase = createLiveCatalogShowcase({
        // The header stands from the first render: so does the column, until
        // it folds — alone, or with every panel hidden. Not on a phone, whose
        // categories are a page of their own: nothing there to fold.
        shown: computed(
            () =>
                !this.columnless() &&
                !this.railFolded() &&
                (this.phone() || !this.panelsHidden())
        ),
        tiles: computed(() => !this.loading()),
        lead: this.lead,
    });

    constructor() {
        effect(() => {
            const drawn = [...this.drawn().values()];
            untracked(() => this.drawnRowsChange.emit(drawn));
        });
        let previous: string | null = null;
        effect(() => {
            const key = this.topKey();
            if (previous !== null && previous !== key) {
                this.grid()?.nativeElement.scrollTo?.({ top: 0 });
            }
            previous = key;
        });
    }

    loadMore(): void {
        if (this.hasMore()) this.limit.update((limit) => limit + RENDER_CHUNK);
    }

    activate(tile: GridListItem): void {
        const row = this.drawn().get(tile);
        if (row) this.channelActivated.emit(row);
    }

    toggleFavorite(tile: GridListItem): void {
        const row = this.drawn().get(tile);
        if (row) this.favoriteToggled.emit(row);
    }

    tellVisible(tiles: readonly GridListItem[]): void {
        this.visibleRowsChange.emit(this.rowsOf(tiles));
    }

    readonly tellPassing = (tiles: readonly GridListItem[]): void =>
        this.rowsPassing()?.(this.rowsOf(tiles));

    private rowsOf(tiles: readonly GridListItem[]): readonly T[] {
        const drawn = this.drawn();
        return tiles
            .map((tile) => drawn.get(tile))
            .filter((row): row is T => row !== undefined);
    }
}
