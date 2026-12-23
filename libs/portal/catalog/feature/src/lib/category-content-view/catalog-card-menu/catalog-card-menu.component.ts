import { ViewportRuler } from '@angular/cdk/scrolling';
import {
    afterNextRender,
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    DOCUMENT,
    inject,
    Injector,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatMenu, MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import type { GridCardMenuRequest } from '@iptvnator/portal/shared/ui';
import type {
    PortalCatalogCardActions,
    PortalCatalogGridFavorites,
    PortalCatalogHiddenTitles,
    PortalCatalogTitleLists,
} from '@iptvnator/portal/shared/util';
import {
    CatalogHiddenToastComponent,
    type CatalogHiddenToastData,
} from './catalog-hidden-toast.component';

/** How long « Annuler » stays: the old toast's 6 000 ms. */
export const HIDDEN_TITLE_UNDO_MS = 6000;

/**
 * C86 A (Hugo, 19 Nov 2026 at 17:50): the old menu's margins, kept on this
 * menu's real size. It stopped 20px from the right edge (`ContextMenu.tsx:59`,
 * `innerWidth − 220` for its 200px). At the bottom it kept room for a guessed
 * `n × 36 + 12` (`:60`) around rows of 35.5px in a 10px frame: 2 + n / 2 px
 * left over, 3.5px under a series' three rows, 5px under a film's six — 4px,
 * as Hugo chose, is within 1px of both.
 */
export const CARD_MENU_RIGHT_MARGIN_PX = 20;
export const CARD_MENU_BOTTOM_MARGIN_PX = 4;

/**
 * Where a window smaller than the menu leaves it: the old menu's floor at
 * the left and top (`ContextMenu.tsx:59-60`, `Math.max(8, …)`).
 */
export const CARD_MENU_EDGE_PX = 8;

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
 * and near an edge it stays at the pointer as the old one did (C83 B).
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
    styles: `
        :host {
            display: contents;
        }

        /* A zero-size point the menu opens from, placed at the pointer. */
        .catalog-card-menu-anchor {
            position: fixed;
            width: 0;
            height: 0;
            opacity: 0;
            pointer-events: none;
        }

        /*
         * C80 B (Hugo, 19 Nov 2026 at 16:25): the old .ctxMenu
         * (notes/ecrans-ancien/fiche-film.md:98-108, bibliotheque.md:390-398),
         * on this menu's panel only: every other menu keeps the app's
         * (styles.scss, controls.menu-panel). The Aurora roles: the raised
         * surface #15151c, the line and the hover #24242e, the text #eeeef2.
         */
        ::ng-deep
            .cdk-overlay-pane
            .mat-mdc-menu-panel.catalog-card-menu-panel {
            --mat-menu-container-color: var(--app-content-bg, #15151c);
            --mat-menu-container-shape: 9px;
            --mat-menu-item-label-text-color: var(--app-heading-color, #eeeef2);
            --mat-menu-item-label-text-size: 13px;
            --mat-menu-item-label-text-line-height: 1.5;
            /* The old icon took the colour of its words. */
            --mat-menu-item-icon-color: currentColor;
            --mat-menu-item-icon-size: 15px;
            --mat-menu-item-spacing: 9px;
            --mat-menu-item-hover-state-layer-color: var(
                --app-card-hover-bg,
                #24242e
            );
            /*
             * The old menu focused nothing as it opened: the row Material
             * focuses then stays unlit; the keyboard's focus is lit below.
             */
            --mat-menu-item-focus-state-layer-color: transparent;
            min-width: 200px;
            border: 1px solid var(--app-separator, #24242e);
            box-shadow: 0 18px 50px rgba(0, 0, 0, 0.6);
        }

        ::ng-deep
            .cdk-overlay-pane
            .mat-mdc-menu-panel.catalog-card-menu-panel
            .mat-mdc-menu-content {
            padding: 4px;
        }

        /* 8px 10px around 19.5px of words: 35.5px, as the old rows. */
        ::ng-deep
            .cdk-overlay-pane
            .mat-mdc-menu-panel.catalog-card-menu-panel
            .mat-mdc-menu-item {
            min-height: 0;
            padding: 8px 10px;
            border-radius: 9px;
        }

        /* Under a finger, 48px a row, as every other menu (3.31). */
        @media (hover: none) and (pointer: coarse) {
            ::ng-deep
                .cdk-overlay-pane
                .mat-mdc-menu-panel.catalog-card-menu-panel
                .mat-mdc-menu-item {
                min-height: 48px;
            }
        }

        ::ng-deep
            .cdk-overlay-pane
            .mat-mdc-menu-panel.catalog-card-menu-panel
            .mat-mdc-menu-item
            .mat-icon {
            font-size: 15px;
            line-height: 15px;
        }

        ::ng-deep
            .cdk-overlay-pane
            .mat-mdc-menu-panel.catalog-card-menu-panel
            .mat-mdc-menu-item:not([disabled]):focus-visible {
            background-color: var(--app-card-hover-bg, #24242e);
        }

        ::ng-deep
            .cdk-overlay-pane
            .mat-mdc-menu-panel.catalog-card-menu-panel
            .mat-mdc-menu-item[disabled] {
            opacity: 0.45;
        }

        /*
         * In: the old fadeUp, 130ms on its ease. Material only follows its
         * own animations, so this one never holds the panel's clicks. Out:
         * at once, as every menu (styles.scss).
         */
        ::ng-deep
            .cdk-overlay-pane
            .mat-mdc-menu-panel.catalog-card-menu-panel:not(
                .mat-menu-panel-exit-animation
            ):not(.mat-menu-panel-animations-disabled) {
            animation: catalog-card-menu-fade-up 130ms
                cubic-bezier(0.2, 0.7, 0.3, 1) -16ms;
        }

        @keyframes catalog-card-menu-fade-up {
            from {
                opacity: 0;
                transform: translateY(6px);
            }
        }
    `,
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

    protected readonly position = signal({ x: '0px', y: '0px' });
    /** The card the menu was opened on; kept while the menu closes. */
    protected readonly item = signal<Record<string, unknown> | null>(null);
    private readonly trigger = viewChild.required(MatMenuTrigger);
    private readonly menu = viewChild.required(MatMenu);
    private readonly snackBar = inject(MatSnackBar);
    private readonly translate = inject(TranslateService);
    private readonly changeDetector = inject(ChangeDetectorRef);
    private readonly injector = inject(Injector);
    private readonly document = inject(DOCUMENT);
    private readonly viewport = inject(ViewportRuler);

    /** Opens at the card the grid names, replacing a menu still open. */
    open(request: GridCardMenuRequest): void {
        if (!this.hiddenTitles()?.supported()) return;
        request.event.preventDefault();
        this.item.set(request.item);
        // Asked for now, it is there once the pointer reaches its row.
        this.actions()?.prepareLink?.(request.item);
        this.position.set({
            x: `${request.clientX}px`,
            y: `${request.clientY}px`,
        });
        // Without a zone the view renders a frame later: render the card's
        // rows and move the anchor now, so the menu opens on them, at the
        // pointer (it opened on the card before, « Hide » alone).
        this.changeDetector.detectChanges();
        const trigger = this.trigger();
        if (trigger.menuOpen) trigger.closeMenu();
        queueMicrotask(() => {
            this.trigger().openMenu();
            // Material places it once the page has rendered, before the
            // paint: right after that, put it back at the pointer (C83 B).
            afterNextRender(() => this.keepAtPointer(request), {
                injector: this.injector,
            });
        });
    }

    /**
     * C83 B (Hugo, 19 Nov 2026 at 17:12): near an edge, the old menu stayed
     * at the pointer and only slid up, or left, just enough to fit the window
     * (`ContextMenu.tsx:57-66`, on a guessed size); Material turns it over,
     * above or before the pointer. Read where Material put it (its real
     * size), move the anchor so the same side lands where the old menu
     * would be, and let Material place it again on that side. Where neither
     * side is at the pointer (a window smaller than the menu, which Material
     * pushes in), its place stays.
     */
    private keepAtPointer({ clientX, clientY }: GridCardMenuRequest): void {
        const trigger = this.trigger();
        const pane = this.document
            .getElementById(this.menu().panelId)
            ?.closest('.cdk-overlay-pane');
        if (!trigger.menuOpen || !pane) return;
        const box = pane.getBoundingClientRect();
        const near = (a: number, b: number) => Math.abs(a - b) < 1;
        const after = near(box.left, clientX);
        const below = near(box.top, clientY);
        if (!(after || near(box.right, clientX))) return;
        if (!(below || near(box.bottom, clientY))) return;
        const { width, height } = this.viewport.getViewportSize();
        const left = Math.min(
            clientX,
            Math.max(
                CARD_MENU_EDGE_PX,
                width - CARD_MENU_RIGHT_MARGIN_PX - box.width
            )
        );
        const top = Math.min(
            clientY,
            Math.max(
                CARD_MENU_EDGE_PX,
                height - CARD_MENU_BOTTOM_MARGIN_PX - box.height
            )
        );
        // Material holds the side it chose: the menu's left or right edge on
        // the anchor, and its top or bottom.
        const x = after ? left : left + box.width;
        const y = below ? top : top + box.height;
        if (near(x, clientX) && near(y, clientY)) return;
        this.position.set({ x: `${x}px`, y: `${y}px` });
        this.changeDetector.detectChanges();
        trigger.updatePosition();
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
        // « Masqué », the name, then where the list is: « Réglages ▸ Général… »
        // (the old toast said « Réseau », stale there: its list was in
        // Catalogue).
        const data: CatalogHiddenToastData = {
            message: this.translate.instant('WORKSPACE.CARD_MENU.HIDDEN'),
            name: title.name,
            hint: this.translate.instant('WORKSPACE.CARD_MENU.HIDDEN_HINT'),
            undoLabel: this.translate.instant('PORTALS.MULTI_SOURCE.UNDO'),
            closeLabel: this.translate.instant('CLOSE'),
        };
        this.snackBar
            .openFromComponent(CatalogHiddenToastComponent, {
                data,
                duration: HIDDEN_TITLE_UNDO_MS,
                panelClass: ['app-toast', 'app-toast--success'],
            })
            .onAction()
            .subscribe(() => hidden.unhide(title));
    }
}
