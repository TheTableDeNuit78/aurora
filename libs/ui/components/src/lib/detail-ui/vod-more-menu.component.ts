import {
    CdkConnectedOverlay,
    CdkOverlayOrigin,
    type ConnectedPosition,
} from '@angular/cdk/overlay';
import {
    afterNextRender,
    ChangeDetectionStrategy,
    Component,
    computed,
    ElementRef,
    input,
    inject,
    Injector,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { TmdbRuntimeService, type TmdbMatchContext } from '@iptvnator/services';
import { LazyMatDialog } from '../lazy-dialog/lazy-mat-dialog';
import { dialogSize } from '../dialog-shell/dialog-size';
import type {
    VodSourceDescriptor,
    VodSourceMatchKind,
} from '@iptvnator/shared/interfaces';
import { VodSourcesMenuComponent } from '../vod-sources/vod-sources-menu.component';
import type {
    VodMoreMenuItem,
    VodMoreMenuSection,
} from './vod-more-menu.model';

type MenuView = 'menu' | 'sources';

/** The list against one edge of its button, under it or above it, 4 px off. */
function menuPlace(
    edge: 'start' | 'end',
    side: 'below' | 'above'
): ConnectedPosition {
    const below = side === 'below';
    return {
        originX: edge,
        originY: below ? 'bottom' : 'top',
        overlayX: edge,
        overlayY: below ? 'top' : 'bottom',
        offsetY: below ? 4 : -4,
        panelClass: `vod-more-menu-pane--${side}`,
    };
}

/**
 * The "…" button of the details action row and its dropdown. It prefers the
 * button's left edge, as the old sheet's list, flips upward, then to the right
 * edge, and shifts inside the viewport when no position fits. Rows are plain buttons
 * with `role="menuitem"`, reachable with the arrow keys; Escape and an
 * outside click close the menu. Selecting the `sources` row swaps the panel
 * to the alternative-sources list.
 */
@Component({
    selector: 'app-vod-more-menu',
    imports: [
        CdkConnectedOverlay,
        CdkOverlayOrigin,
        MatIcon,
        MatTooltip,
        TranslatePipe,
        VodSourcesMenuComponent,
    ],
    templateUrl: './vod-more-menu.component.html',
    styleUrl: './vod-more-menu.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    // C475 B (taken at night, 10 Dec 2026 at 09:27): with no row, the « ⋯ »
    // is not greyed but absent — a button that does nothing is not drawn.
    host: { '[hidden]': '!hasRows()' },
})
export class VodMoreMenuComponent {
    readonly sections = input.required<readonly VodMoreMenuSection[]>();
    readonly label = input.required<string>();
    readonly testId = input<string | null>(null);
    /**
     * A word on the button instead of the bare « ⋯ »: the icon, the word and
     * a chevron, the visible word naming it (no tooltip, no other label).
     */
    readonly triggerLabel = input<string | null>(null);
    readonly triggerIcon = input('more_horiz');
    readonly tmdbMatch = input<TmdbMatchContext | null>(null);
    private readonly runtime = inject(TmdbRuntimeService);
    private readonly dialogs = inject(LazyMatDialog);

    // Alternative sources, shown by the `sources` row.
    readonly sources = input<VodSourceDescriptor[]>([]);
    readonly sourcesTitle = input('');
    readonly matchKind = input<VodSourceMatchKind>('title-year');
    readonly autoFailoverEnabled = input(false);
    readonly playbackLive = input(false);
    readonly resumeLabel = input<string | null>(null);

    readonly selected = output<string>();
    readonly sourcePlayRequested = output<string>();
    readonly sourcePinRequested = output<string>();
    readonly sourceCheckRequested = output<string>();
    readonly autoFailoverToggled = output<boolean>();

    readonly isOpen = signal(false);
    readonly view = signal<MenuView>('menu');
    /**
     * Only the sheet's own actions. C152 c (Hugo, 27 Nov 2026 at 02:12: « je
     * pense qu'il faudrait supprimer cette option en soi comme elle faisait
     * rien de base avant »): a sheet opened from Favourites or Recent no
     * longer adds « Open in <account> », which led to the same sheet in its
     * account — only the top tab changed. A channel keeps its own.
     */
    readonly menuSections = computed<readonly VodMoreMenuSection[]>(() => {
        const sections = this.sections().filter(
            (section) => section.items.length
        );
        if (this.tmdbMatch() && this.runtime.isEnabled()) {
            sections.push({
                items: [
                    {
                        id: 'tmdb-match',
                        labelKey: 'TMDB_MATCH.MENU',
                        icon: 'manage_search',
                        testId: 'tmdb-match-menu',
                    },
                ],
            });
        }
        return sections;
    });
    readonly hasRows = computed(() => this.menuSections().length > 0);

    private readonly injector = inject(Injector);
    private readonly overlay = viewChild(CdkConnectedOverlay);
    private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
    private readonly trigger =
        viewChild.required<ElementRef<HTMLButtonElement>>('triggerButton');

    /**
     * Where the old sheet's list opened (`.menuActionsListe`,
     * styles.css:4813-4822), for the bare « ⋯ » and the labelled button
     * alike: under the button, left edges aligned, 4 px lower (`margin: 4px
     * 0`); short of room, above it, then right edges aligned
     * (`position-try-fallbacks: flip-block, flip-inline, flip-block
     * flip-inline`). The overlay still pushes it inside the window.
     */
    readonly overlayPositions: ConnectedPosition[] = [
        menuPlace('start', 'below'),
        menuPlace('start', 'above'),
        menuPlace('end', 'below'),
        menuPlace('end', 'above'),
    ];

    /**
     * What it leaves free of the window: at both sides, a phone's sheet's own
     * 16 px, that its `max-width` counts twice; the 4 px above are added once
     * it is pushed inside. `end` stays 0: the CDK already takes `start` off
     * the right side too, and counted again, a menu opened from a button on
     * the right was pushed 16 px too far, against the left edge.
     */
    protected readonly edges = { top: 18, bottom: 18, start: 16, end: 0 };

    toggle(): void {
        if (this.isOpen()) {
            this.close();
            return;
        }
        this.view.set('menu');
        this.isOpen.set(true);
        this.focusRow(0);
    }

    close(restoreFocus = false): void {
        if (!this.isOpen()) {
            return;
        }
        this.isOpen.set(false);
        this.view.set('menu');
        if (restoreFocus) {
            this.trigger().nativeElement.focus();
        }
    }

    showMenu(): void {
        this.view.set('menu');
        this.placeAgain();
        this.focusRow(0);
    }

    select(item: VodMoreMenuItem): void {
        if (item.disabled) {
            return;
        }
        if (item.kind === 'sources') {
            this.view.set('sources');
            this.placeAgain();
            this.focusFirstControl();
            return;
        }
        this.close(true);
        if (item.id === 'tmdb-match') {
            void this.openTmdbMatch();
            return;
        }
        this.selected.emit(item.id);
    }

    /**
     * The mouse or the keyboard on « Choisir la bonne fiche »: its code and
     * its first titles are asked then, and the click finds them.
     */
    rowReached(item: VodMoreMenuItem): void {
        const data = this.tmdbMatch();
        if (item.id !== 'tmdb-match' || !data || !this.runtime.isEnabled())
            return;
        Promise.all([
            import('../tmdb-match-dialog/tmdb-match-titles').then((titles) => {
                // The click came first: the dialog asks for itself, and an
                // answer kept now would be shown by the next opening.
                if (this.isOpen())
                    titles.askTmdbTitlesAhead(this.injector, data);
            }),
            this.dialogs.resolve(),
            import('../tmdb-match-dialog/tmdb-match-dialog.component'),
        ]).catch(() => undefined); // The click asks again, and says it.
    }

    private async openTmdbMatch(): Promise<void> {
        const data = this.tmdbMatch();
        if (!data || !this.runtime.isEnabled()) return;
        const [dialog, component] = await Promise.all([
            this.dialogs.resolve(),
            import('../tmdb-match-dialog/tmdb-match-dialog.component'),
        ]);
        dialog.open(component.TmdbMatchDialogComponent, {
            ...dialogSize('md'),
            data,
            autoFocus: 'input',
        });
    }

    onOverlayKeydown(event: KeyboardEvent): void {
        if (event.key === 'Escape') {
            event.preventDefault();
            this.close(true);
        } else if (event.key === 'Tab') {
            this.close();
        }
    }

    onTriggerKeydown(event: KeyboardEvent): void {
        if (event.key === 'ArrowDown' && !this.isOpen()) {
            event.preventDefault();
            this.toggle();
        }
    }

    onMenuKeydown(event: KeyboardEvent): void {
        // Taken here, not only by the overlay: the dispatcher hands a key to
        // the topmost overlay, and a row's tooltip would keep it for itself.
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            this.close(true);
            return;
        }
        if (this.view() !== 'menu') {
            return;
        }
        const rows = this.rows();
        if (rows.length === 0) {
            return;
        }
        const current = rows.indexOf(document.activeElement as HTMLElement);
        let next: number | null = null;
        switch (event.key) {
            case 'ArrowDown':
                next = (current + 1) % rows.length;
                break;
            case 'ArrowUp':
                next = (current - 1 + rows.length) % rows.length;
                break;
            case 'Home':
                next = 0;
                break;
            case 'End':
                next = rows.length - 1;
                break;
        }
        if (next !== null) {
            event.preventDefault();
            rows[next].focus();
        }
    }

    /** Playing from a row hands the screen back to the player. */
    onSourcePlay(sourceId: string): void {
        this.close();
        this.sourcePlayRequested.emit(sourceId);
    }

    onSourcePin(sourceId: string): void {
        this.close();
        this.sourcePinRequested.emit(sourceId);
    }

    private rows(): HTMLElement[] {
        const panel = this.panel()?.nativeElement;
        return panel
            ? Array.from(
                  panel.querySelectorAll<HTMLElement>(
                      '[role="menuitem"]:not([disabled])'
                  )
              )
            : [];
    }

    private focusRow(index: number): void {
        // The overlay attaches after this change detection pass.
        setTimeout(() => this.rows()[index]?.focus());
    }

    /**
     * The sources are wider and taller than the menu: left where the menu was
     * placed, they leave the window by its left edge. Placed in the render
     * that swaps them, before they are painted.
     */
    private placeAgain(): void {
        afterNextRender(() => this.overlay()?.overlayRef?.updatePosition(), {
            injector: this.injector,
        });
    }

    /** The sources panel replaces the focused row; focus follows into it. */
    private focusFirstControl(): void {
        setTimeout(() =>
            this.panel()
                ?.nativeElement.querySelector<HTMLElement>(
                    'button:not([disabled])'
                )
                ?.focus()
        );
    }
}
