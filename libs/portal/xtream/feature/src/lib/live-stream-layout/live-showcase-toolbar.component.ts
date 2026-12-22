import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { map } from 'rxjs/operators';
import {
    CatalogShowcaseLayoutService,
    isPortalChannelSortMode,
    PortalChannelSortMode,
} from '@iptvnator/portal/shared/util';
import { LiveListSearchComponent } from './live-list-search.component';
import { formatLiveCount } from './live-page-header.component';
import { createLiveTileSizes, type LiveTilesView } from './live-tiles-view';

/**
 * The old sort list of Direct (C64 A, `125224.png`: « Numéro de chaîne »
 * chosen): IPTVnator's channel sort, under the old names — its provider's
 * order is the old « Numéro de chaîne ».
 */
export const LIVE_TOOLBAR_SORT_OPTIONS: readonly {
    readonly mode: PortalChannelSortMode;
    readonly labelKey: string;
}[] = [
    { mode: 'server', labelKey: 'WORKSPACE.SORT_SELECT.CHANNEL_NUMBER' },
    { mode: 'name-asc', labelKey: 'WORKSPACE.SORT_SELECT.NAME_ASC' },
    { mode: 'name-desc', labelKey: 'WORKSPACE.SORT_SELECT.NAME_DESC' },
];

/**
 * The old Aurora's Direct toolbar (T12 D4, `notes/ecrans-ancien/direct.md`
 * § 6, capture `125224.png`): right of the categories column, above the
 * grid — the sort list (C64 A), « Rafraîchir » (« Maj… », its icon turning,
 * while it runs), « Catégories », « Vue grille / Vue liste » and, on the
 * tiles, the four sizes; « 20 979 résultat(s) » at the far right. Each runs
 * what IPTVnator already has, lent by the workspace as for Films' toolbar
 * (`CatalogShowcaseLayoutService`): the channel sort, the playlist refresh,
 * the categories' manage dialog, the cover-size setting. « Sans doublons »
 * is not IPTVnator's (C61); « Masquer ceux qui ne répondent pas » is Aurora's
 * muted list (C103 A), lent by the page.
 */
@Component({
    selector: 'app-live-showcase-toolbar',
    imports: [LiveListSearchComponent, MatIcon, MatTooltip, TranslatePipe],
    template: `
        <!-- The old field heads the toolbar (C70 A, direct.md:363-364). -->
        <app-live-list-search />
        <!-- Then the old sort list (C64 A), Films' own. -->
        <select
            class="catalog-toolbar__sort"
            data-test-id="live-sort-select"
            [attr.aria-label]="'WORKSPACE.SHOWCASE_TOOLBAR.SORT' | translate"
            (change)="sortChanged($event)"
        >
            @for (option of sortOptions; track option.mode) {
                <option
                    [value]="option.mode"
                    [selected]="option.mode === sortMode()"
                >
                    {{ option.labelKey | translate }}
                </option>
            }
        </select>
        <button
            type="button"
            class="catalog-toolbar__button"
            data-test-id="live-refresh"
            [class.is-busy]="refreshing()"
            [attr.aria-busy]="refreshing()"
            [disabled]="!canRefresh()"
            (click)="refresh()"
            [matTooltip]="
                'WORKSPACE.SHOWCASE_TOOLBAR.REFRESH_TOOLTIP' | translate
            "
        >
            <mat-icon aria-hidden="true" svgIcon="sync" />
            <span>{{
                (refreshing()
                    ? 'WORKSPACE.SHOWCASE_TOOLBAR.REFRESHING'
                    : 'WORKSPACE.SHOWCASE_TOOLBAR.REFRESH'
                ) | translate
            }}</span>
        </button>
        <button
            type="button"
            class="catalog-toolbar__button"
            data-test-id="live-manage-categories"
            [attr.aria-label]="
                'WORKSPACE.CONTEXT.MANAGE_CATEGORIES' | translate
            "
            [disabled]="!canManageCategories()"
            [class.is-on]="categoriesShown() !== null"
            (click)="manageCategories()"
            [matTooltip]="
                'WORKSPACE.SHOWCASE_TOOLBAR.CATEGORIES_TOOLTIP' | translate
            "
        >
            <mat-icon aria-hidden="true" svgIcon="tune" />
            <!-- The old « Catégories (N) » while some are masked (C69 A). -->
            @let shown = categoriesShown();
            @if (shown !== null) {
                <span>{{
                    'WORKSPACE.SHOWCASE_TOOLBAR.CATEGORIES_SHOWN'
                        | translate: { count: shown }
                }}</span>
            } @else {
                <span>{{
                    'WORKSPACE.SHOWCASE_TOOLBAR.CATEGORIES' | translate
                }}</span>
            }
        </button>
        <!-- The old « Vue grille / Vue liste » pill (direct.md:372-374),
             Films' own look (C61 2 B). -->
        @let liveView = view();
        <div
            class="catalog-toolbar__views"
            role="group"
            data-test-id="live-view-toggle"
        >
            <button
                type="button"
                data-test-id="live-view-grid"
                [class.is-on]="liveView === 'grid'"
                [attr.aria-pressed]="liveView === 'grid'"
                [attr.aria-label]="
                    'WORKSPACE.SHOWCASE_TOOLBAR.VIEW_GRID' | translate
                "
                (click)="chooseView('grid')"
            >
                <mat-icon aria-hidden="true" svgIcon="movie" />
            </button>
            <button
                type="button"
                data-test-id="live-view-list"
                [class.is-on]="liveView === 'list'"
                [attr.aria-pressed]="liveView === 'list'"
                [attr.aria-label]="
                    'WORKSPACE.SHOWCASE_TOOLBAR.VIEW_LIST' | translate
                "
                (click)="chooseView('list')"
            >
                <mat-icon aria-hidden="true" svgIcon="playlist_play" />
            </button>
        </div>
        @if (liveView === 'grid') {
            <!-- On the tiles only, the old size pill (direct.md:375-379):
                 the cover-size setting, which sets the tiles' width. -->
            @let coverSize = sizes.current();
            <div
                class="catalog-toolbar__views catalog-toolbar__sizes"
                role="group"
                data-test-id="live-size-toggle"
                [attr.aria-label]="
                    'WORKSPACE.SHOWCASE_TOOLBAR.SIZES' | translate
                "
            >
                @for (size of sizes.options; track size.value) {
                    <button
                        type="button"
                        [attr.data-test-id]="'live-size-' + size.value"
                        [class.is-on]="coverSize === size.value"
                        [attr.aria-pressed]="coverSize === size.value"
                        [attr.aria-label]="size.labelKey | translate"
                        [matTooltip]="size.labelKey | translate"
                        (click)="sizes.set(size.value)"
                    >
                        <span
                            class="catalog-toolbar__cover"
                            aria-hidden="true"
                            [style.height.px]="size.height"
                            [style.width.px]="size.width"
                        ></span>
                    </button>
                }
            </div>
        }
        <!-- The old « Masquer ceux qui ne répondent pas (N) » (C103 A,
             direct.md § 6 point 7): once a channel is known not to answer;
             Films' own look. -->
        @if (mutedCount() > 0) {
            <button
                type="button"
                class="catalog-toolbar__button"
                data-test-id="live-hide-muted"
                [class.is-on]="hideMuted()"
                [attr.aria-pressed]="hideMuted()"
                (click)="hideMutedChange.emit(!hideMuted())"
                [matTooltip]="
                    'WORKSPACE.SHOWCASE_TOOLBAR.HIDE_MUTED_LIVE_TOOLTIP'
                        | translate
                "
            >
                <mat-icon aria-hidden="true" svgIcon="warning" />
                <span>{{
                    'WORKSPACE.SHOWCASE_TOOLBAR.HIDE_MUTED'
                        | translate: { count: mutedCount() }
                }}</span>
            </button>
        }
        <span
            class="live-toolbar-count"
            role="status"
            aria-atomic="true"
            data-test-id="live-result-count"
            >{{
                'WORKSPACE.SHOWCASE_TOOLBAR.RESULTS'
                    | translate: { count: formattedCount() }
            }}</span
        >
    `,
    styleUrl: './live-showcase-toolbar.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LiveShowcaseToolbarComponent {
    /** The channels the grid lists, all of them (not the loaded window). */
    readonly count = input.required<number>();
    /** Direct's one sort, the grid's and the list's (C64 A). */
    readonly sortMode = input<PortalChannelSortMode>('server');
    readonly sortModeChange = output<PortalChannelSortMode>();
    readonly sortOptions = LIVE_TOOLBAR_SORT_OPTIONS;
    /** The tiles or the rows (`direct.md` § 6 point 5), kept by the page. */
    readonly view = input<LiveTilesView>('grid');
    readonly viewChange = output<LiveTilesView>();
    /** The four sizes, IPTVnator's cover-size setting. */
    readonly sizes = createLiveTileSizes();
    /** The channels known to answer without a byte (C103 A), and their switch. */
    readonly mutedCount = input(0);
    readonly hideMuted = input(false);
    readonly hideMutedChange = output<boolean>();

    private readonly layout = inject(CatalogShowcaseLayoutService);
    private readonly translate = inject(TranslateService);
    private readonly language = toSignal(
        this.translate.onLangChange.pipe(map((event) => event.lang)),
        {
            initialValue:
                this.translate.currentLang || this.translate.defaultLang,
        }
    );

    readonly refreshing = computed(
        () => this.layout.refresh()?.busy?.() ?? false
    );
    // Shown always, as the old ones were: disabled while nothing is lent or
    // while the workspace says no.
    readonly canRefresh = computed(
        () => (this.layout.refresh()?.enabled() ?? false) && !this.refreshing()
    );
    readonly canManageCategories = computed(
        () => this.layout.manageCategories()?.enabled() ?? false
    );
    /** The old « Catégories (N) »: the shown ones while some are masked. */
    readonly categoriesShown = computed(
        () => this.layout.manageCategories()?.count?.() ?? null
    );
    readonly formattedCount = computed(() =>
        formatLiveCount(this.count(), this.language())
    );

    sortChanged(event: Event): void {
        const mode = (event.target as HTMLSelectElement | null)?.value;
        if (isPortalChannelSortMode(mode) && mode !== this.sortMode()) {
            this.sortModeChange.emit(mode);
        }
    }

    chooseView(view: LiveTilesView): void {
        if (view !== this.view()) this.viewChange.emit(view);
    }

    refresh(): void {
        if (this.canRefresh()) this.layout.refresh()?.run();
    }

    manageCategories(): void {
        if (this.canManageCategories()) this.layout.manageCategories()?.run();
    }
}
