import {
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    DestroyRef,
    DOCUMENT,
    ElementRef,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
    untracked,
    viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { TranslatePipe } from '@ngx-translate/core';
import { injectKeepMenuAtPointer } from '@iptvnator/ui/components';
import { contextMenuGroups } from './controls-context-menu';
import type { ControlsMenuSelection } from './controls-menu-selection';
import type { ControlsMenuState } from './controls-menu-state';
import type { ControlsSettings } from './controls-settings';
import type { PlayerController } from './player-controls.model';
import { isTouchPhone } from './touch-phone';

/** Where a right-click is not on the picture: it keeps what it does there. */
const NOT_THE_PICTURE =
    '.player-controls-host, button, a, input, select, textarea, [role="slider"]';

/**
 * Idea 34 (Hugo's pick): « clic droit sur l'image : langue, sous-titres,
 * vitesse, format, épisode suivant, plein écran, là où est ta souris. Tout se
 * fait d'une main, sans aller chercher la roue en bas. » The choices of ⚙ in
 * the menu of a film's card; a choice closes it. On the picture only: the
 * dock, its panels and the subtitle button keep their own right-click. PC
 * only: a phone has no right-click, and its long press is not one.
 *
 * Material's veil takes the click that closes it, so that click never pauses
 * the film; a second right-click takes the menu there.
 */
@Component({
    selector: 'app-player-context-menu',
    templateUrl: './player-context-menu.component.html',
    styleUrl: './player-context-menu.component.scss',
    imports: [MatIconModule, MatMenuModule, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlayerContextMenuComponent {
    readonly controller = input.required<PlayerController>();
    readonly settings = input.required<ControlsSettings>();
    readonly selection = input.required<ControlsMenuSelection>();
    readonly menus = input.required<ControlsMenuState>();
    /** The picture and what lies over it. */
    readonly surface = input<HTMLElement | null>(null);
    readonly isFullscreen = input(false);
    readonly canFullscreen = input(false);
    readonly loading = input(false);
    readonly nextEpisode = output<void>();
    readonly fullscreen = output<void>();
    readonly closed = output<void>();

    /** The menu on screen: none, or one, new at each right-click. */
    protected readonly openings = signal<
        readonly { id: number; x: number; y: number }[]
    >([]);
    protected readonly groups = computed(() =>
        contextMenuGroups({
            groups: this.settings().groups(),
            capabilities: this.controller().capabilities(),
            state: this.controller().state(),
            selection: this.selection(),
        })
    );
    protected readonly hasEpisodes = computed(
        () => this.controller().capabilities().seriesNavigation
    );
    private readonly anchor = viewChild('anchor', { read: MatMenuTrigger });
    private readonly host =
        inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    private readonly document = inject(DOCUMENT);
    private readonly changeDetector = inject(ChangeDetectorRef);
    /** Near an edge it stays at the pointer, as a card's menu (C83 B). */
    private readonly keepAtPointer = injectKeepMenuAtPointer(
        this.anchor,
        (x, y) =>
            this.openings.update((openings) =>
                openings.map(({ id }) => ({ id, ...this.inPlayer(x, y) }))
            )
    );
    private readonly phone = isTouchPhone();
    private opened = 0;

    constructor() {
        effect((onCleanup) => {
            const surface = this.surface();
            if (!surface || this.phone) {
                return;
            }
            const open = (event: MouseEvent) => this.onPicture(event);
            surface.addEventListener('contextmenu', open);
            onCleanup(() => surface.removeEventListener('contextmenu', open));
        });
        effect((onCleanup) => {
            if (this.openings().length === 0) {
                return;
            }
            const move = (event: MouseEvent) => this.onVeil(event);
            this.document.addEventListener('contextmenu', move, true);
            onCleanup(() =>
                this.document.removeEventListener('contextmenu', move, true)
            );
        });
        // F, Escape or a double-click: the picture is no longer there.
        effect(() => {
            this.isFullscreen();
            untracked(() => this.close());
        });
        inject(DestroyRef).onDestroy(() => this.menus().contextOpen.set(false));
    }

    protected close(): void {
        if (this.openings().length === 0) {
            return;
        }
        this.openings.set([]);
        this.menus().contextOpen.set(false);
        this.closed.emit();
    }

    private onPicture(event: MouseEvent): void {
        if (
            event.defaultPrevented ||
            (event as PointerEvent).pointerType === 'touch' ||
            !this.isPicture(event.target)
        ) {
            return;
        }
        this.open(event);
    }

    /** The menu is open: its veil, over the whole window, gets them all. */
    private onVeil(event: MouseEvent): void {
        event.preventDefault();
        if (
            event.target instanceof Element &&
            event.target.closest('.mat-mdc-menu-panel')
        ) {
            return;
        }
        const under = this.document
            .elementsFromPoint(event.clientX, event.clientY)
            .find((element) => !element.closest('.cdk-overlay-container'));
        if (this.isPicture(under)) {
            this.open(event);
        } else {
            this.close();
        }
    }

    private isPicture(target: EventTarget | null | undefined): boolean {
        return (
            target instanceof Element &&
            !!this.surface()?.contains(target) &&
            !target.closest(NOT_THE_PICTURE)
        );
    }

    private open(event: MouseEvent): void {
        if (
            this.groups().length === 0 &&
            !this.hasEpisodes() &&
            !this.canFullscreen()
        ) {
            return;
        }
        event.preventDefault();
        this.settings().listTracks();
        this.menus().openContext();
        this.openings.set([
            {
                id: ++this.opened,
                ...this.inPlayer(event.clientX, event.clientY),
            },
        ]);
        // Without a zone the view renders a frame later: the menu and the
        // place it opens from, now.
        this.changeDetector.detectChanges();
        this.anchor()?.openMenu();
        this.keepAtPointer(event);
    }

    /** A point of the window, from the player's corner: the anchor's own. */
    private inPlayer(x: number, y: number): { x: number; y: number } {
        const player = this.host.parentElement?.getBoundingClientRect();
        return { x: x - (player?.left ?? 0), y: y - (player?.top ?? 0) };
    }
}
