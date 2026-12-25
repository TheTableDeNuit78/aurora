import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatMenu, MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { TranslatePipe } from '@ngx-translate/core';
import {
    type GridCardMenuRequest,
    injectHiddenTitleToast,
} from '@iptvnator/portal/shared/ui';
import type {
    PortalCatalogCardActions,
    PortalCatalogGridFavorites,
    PortalCatalogHiddenTitles,
    PortalCatalogTitleLists,
} from '@iptvnator/portal/shared/util';
import { injectMenuAtPointer } from '@iptvnator/ui/components';

/**
 * The right-click menu of a Films or Series card: the old card's menu
 * (`MediaCard.tsx:138-265`, `films.md` § 3.2), in its order — « Ouvrir la
 * fiche », the favourites, then on a film « Marquer comme vu », « Copier le
 * lien du flux » and « Télécharger » (C75 A, Hugo, 19 Nov 2026 at 14:29),
 * and « Masquer ce titre » last (C73 B, 18 Nov 2026 at 20:05): « Masqué »
 * and the name, with « Annuler » for 6 s (`CatalogHiddenToastComponent`),
 * which takes the focus the hidden card leaves. Each row hands the card
 * to what the page already does. It opens at the pointer as the channel
 * lists' menu does (`channel-context-menu`); where the facade can hide
 * nothing (Live, Stalker), the native menu stays. It is drawn as the old
 * `.ctxMenu` (C80 B, Hugo, 19 Nov 2026 at 16:25), through its panel's class,
 * and near an edge it stays at the pointer as the old one did (C83 B,
 * `injectMenuAtPointer`).
 */
@Component({
    selector: 'app-catalog-card-menu',
    imports: [MatIconModule, MatMenuModule, TranslatePipe],
    template: `
        <div
            aria-hidden="true"
            class="catalog-card-menu-anchor"
            [style.left]="position().x"
            [style.top]="position().y"
            [matMenuTriggerFor]="menu"
        ></div>
        <mat-menu #menu="matMenu" class="catalog-card-menu-panel">
            @if (item(); as card) {
                <button
                    mat-menu-item
                    type="button"
                    data-test-id="catalog-card-open"
                    (click)="opened.emit(card)"
                >
                    <mat-icon svgIcon="chevron_right" />
                    <span>{{ 'WORKSPACE.CARD_MENU.OPEN' | translate }}</span>
                </button>
                @if (favorites(); as stars) {
                    <!-- One star for both, as the old row had. -->
                    <button
                        mat-menu-item
                        type="button"
                        data-test-id="catalog-card-favorite"
                        [disabled]="stars.ids() === null"
                        (click)="stars.toggle(card)"
                    >
                        <mat-icon svgIcon="star_border" />
                        <span>{{
                            (isIn(stars, card)
                                ? 'WORKSPACE.CARD_MENU.REMOVE_FAVORITE'
                                : 'WORKSPACE.CARD_MENU.ADD_FAVORITE'
                            ) | translate
                        }}</span>
                    </button>
                }
                @if (titleLists(); as lists) {
                    <!-- Idea 122: the choice of its lists, a box each. -->
                    <button
                        mat-menu-item
                        type="button"
                        data-test-id="catalog-card-lists"
                        (click)="lists.choose(card)"
                    >
                        <mat-icon svgIcon="bookmark_border" />
                        <span>{{
                            (isIn(lists, card)
                                ? 'TITLE_LISTS.CHANGE_LISTS'
                                : 'TITLE_LISTS.ADD'
                            ) | translate
                        }}</span>
                    </button>
                }
                @if (actions(); as films) {
                    @if (films.supported()) {
                        @let seen = films.isWatched(card);
                        <button
                            mat-menu-item
                            type="button"
                            data-test-id="catalog-card-watched"
                            [disabled]="!films.canToggleWatched(card)"
                            (click)="toggleWatched(films, card)"
                        >
                            <mat-icon
                                [svgIcon]="
                                    seen ? 'check_circle_outline' : 'check'
                                "
                            />
                            <span>{{
                                (seen
                                    ? 'WORKSPACE.CARD_MENU.MARK_UNWATCHED'
                                    : 'WORKSPACE.CARD_MENU.MARK_WATCHED'
                                ) | translate
                            }}</span>
                        </button>
                        <button
                            mat-menu-item
                            type="button"
                            data-test-id="catalog-card-copy-link"
                            (click)="copyLink(films, card)"
                        >
                            <mat-icon svgIcon="open_in_new" />
                            <span>{{
                                'WORKSPACE.CARD_MENU.COPY_LINK' | translate
                            }}</span>
                        </button>
                        @if (films.canDownload()) {
                            <button
                                mat-menu-item
                                type="button"
                                data-test-id="catalog-card-download"
                                (click)="downloadRequested.emit(card)"
                            >
                                <mat-icon svgIcon="download" />
                                <span>{{
                                    'WORKSPACE.CARD_MENU.DOWNLOAD' | translate
                                }}</span>
                            </button>
                        }
                    }
                }
            }
            <button
                mat-menu-item
                type="button"
                data-test-id="catalog-card-hide"
                (click)="hide()"
            >
                <mat-icon svgIcon="wifi_off" />
                <span>{{ 'WORKSPACE.CARD_MENU.HIDE_TITLE' | translate }}</span>
            </button>
        </mat-menu>
    `,
    styleUrl: './catalog-card-menu.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CatalogCardMenuComponent {
    readonly hiddenTitles = input<PortalCatalogHiddenTitles | undefined>();
    /** The page's star (C68 A), where its cards show one. */
    readonly favorites = input<PortalCatalogGridFavorites | null>(null);
    /** The page's bookmark (idea 122), where its cards show one. */
    readonly titleLists = input<PortalCatalogTitleLists | null>(null);
    /** The film rows (C75 A), where the facade has them. */
    readonly actions = input<PortalCatalogCardActions | null>(null);
    /** « Ouvrir la fiche »: the page opens the card as a click does. */
    readonly opened = output<Record<string, unknown>>();
    /** « Télécharger »: the page opens the film, which downloads itself. */
    readonly downloadRequested = output<Record<string, unknown>>();

    /** The card the menu was opened on; kept while the menu closes. */
    protected readonly item = signal<Record<string, unknown> | null>(null);
    private readonly trigger = viewChild.required(MatMenuTrigger);
    private readonly menu = viewChild.required(MatMenu);
    private readonly atPointer = injectMenuAtPointer(this.trigger, this.menu);
    protected readonly position = this.atPointer.position;
    private readonly toast = injectHiddenTitleToast();

    /** Opens at the card the grid names, replacing a menu still open. */
    open(request: GridCardMenuRequest): void {
        if (!this.hiddenTitles()?.supported()) return;
        request.event.preventDefault();
        this.item.set(request.item);
        // Asked for now, it is there once the pointer reaches its row.
        this.actions()?.prepareLink?.(request.item);
        // Its rows are this card's before the menu opens (it renders them).
        this.atPointer.open(request);
    }

    /**
     * Whether the card is a favourite, or in one of his lists: the grid's own
     * rule, its id, `String(xtream_id)`.
     */
    protected isIn(
        marked: Pick<PortalCatalogGridFavorites, 'ids'>,
        card: Record<string, unknown>
    ): boolean {
        const id = card['xtream_id'];
        return id != null && id !== '' && !!marked.ids()?.has(String(id));
    }

    protected toggleWatched(
        films: PortalCatalogCardActions,
        card: Record<string, unknown>
    ): void {
        void films.toggleWatched(card);
    }

    protected copyLink(
        films: PortalCatalogCardActions,
        card: Record<string, unknown>
    ): void {
        void films.copyLink(card);
    }

    protected hide(): void {
        const hidden = this.hiddenTitles();
        const card = this.item();
        const title = hidden && card ? hidden.hide(card) : null;
        if (!hidden || !title) return;
        this.toast(title.name, () => hidden.unhide(title));
    }
}
