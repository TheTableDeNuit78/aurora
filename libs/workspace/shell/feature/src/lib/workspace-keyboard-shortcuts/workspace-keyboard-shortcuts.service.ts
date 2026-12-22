import { DestroyRef, Injectable, Injector, inject } from '@angular/core';
import { dialogSize } from '@iptvnator/ui/components';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import {
    getKeyboardShortcutGroups,
    isKeyboardShortcutHelpTrigger,
    isTypingInInput,
    isWorkspaceBackShortcut,
    resolveZoomShortcutAction,
    setPlayerKeyBindingsSource,
} from '@iptvnator/portal/shared/util';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import type { PlayerKeyBindings } from '@iptvnator/shared/interfaces';
import { WorkspacePlayerKeysSheetComponent } from './workspace-player-keys-sheet.component';
import {
    WorkspaceBackGestureResult,
    WorkspaceBackGesturesService,
} from '../workspace-back-gestures/workspace-back-gestures.service';
import {
    WorkspaceKeyboardShortcutsDialogComponent,
    WorkspaceKeyboardShortcutsDialogData,
} from './workspace-keyboard-shortcuts-dialog.component';
import {
    StartupIntroStateService,
    WorkspaceModalCoverService,
} from '@iptvnator/workspace/shell/util';

@Injectable()
export class WorkspaceKeyboardShortcutsService {
    private readonly dialog = inject(MatDialog);
    private readonly destroyRef = inject(DestroyRef);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    // Root-provided. The help key must not open a dialog over the modal phone
    // context drawer, nor over the loading screen.
    private readonly modalCover = inject(WorkspaceModalCoverService);
    private readonly backGestures = inject(WorkspaceBackGesturesService);
    private readonly startupIntro = inject(StartupIntroStateService);
    /** Indirection because `window.location.reload` cannot be stubbed. */
    reloadPage: () => void = () => window.location.reload();
    private readonly onDocumentKeydown = (event: KeyboardEvent): void =>
        this.handleKeydown(event);
    private readonly onDocumentKeydownCapture = (event: KeyboardEvent): void =>
        this.handleBackShortcut(event);
    /** The first press of the held Back chord; its repeats follow it. */
    private heldBackChord: WorkspaceBackGestureResult | null = null;
    private readonly onDocumentKeyup = (): void => {
        this.heldBackChord = null;
    };

    private dialogRef: MatDialogRef<
        WorkspaceKeyboardShortcutsDialogComponent,
        unknown
    > | null = null;
    private sheetRef: MatDialogRef<
        WorkspacePlayerKeysSheetComponent,
        unknown
    > | null = null;
    /** Read when asked: the store is not needed to start the shell. */
    private readonly injector = inject(Injector);

    constructor() {
        // Every player reads the keys chosen in « Tes touches » (idea 6)
        // here while the shell is up; IPTVnator's keys when it is not.
        this.destroyRef.onDestroy(
            setPlayerKeyBindingsSource(() => this.playerKeys())
        );
        if (typeof document !== 'undefined') {
            document.addEventListener('keydown', this.onDocumentKeydown);
            document.addEventListener(
                'keydown',
                this.onDocumentKeydownCapture,
                true
            );
            document.addEventListener('keyup', this.onDocumentKeyup, true);
            this.destroyRef.onDestroy(() => {
                document.removeEventListener('keydown', this.onDocumentKeydown);
                document.removeEventListener(
                    'keydown',
                    this.onDocumentKeydownCapture,
                    true
                );
                document.removeEventListener(
                    'keyup',
                    this.onDocumentKeyup,
                    true
                );
            });
        }
    }

    openShortcutsDialog(): void {
        if (this.dialogRef) {
            return;
        }

        const platform = this.getShortcutPlatform();
        const groups = () =>
            getKeyboardShortcutGroups({
                isMac: platform === 'mac',
                isElectron: this.runtime.isElectron,
                playerKeys: this.playerKeys(),
            });
        const dialogRef = this.dialog.open<
            WorkspaceKeyboardShortcutsDialogComponent,
            WorkspaceKeyboardShortcutsDialogData
        >(WorkspaceKeyboardShortcutsDialogComponent, {
            ...dialogSize('lg'),
            autoFocus: 'first-tabbable',
            data: {
                groups: groups(),
                // The keys change under the help while « Tes touches » is
                // open above it.
                liveGroups: groups,
                chooseKeys: () => this.openPlayerKeysSheet(),
                platformIcon:
                    platform === 'mac' ? 'laptop_mac' : 'desktop_windows',
                platformLabelKey:
                    platform === 'mac'
                        ? 'WORKSPACE.SHORTCUTS.PLATFORM.MAC'
                        : 'WORKSPACE.SHORTCUTS.PLATFORM.OTHER',
            },
        });

        this.dialogRef = dialogRef;
        dialogRef
            .afterClosed()
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(() => {
                this.dialogRef = null;
            });
    }

    /**
     * « Tes touches » (mock-up raccourcis.html, idea 6): the sheet opens over
     * the help and the player, on a darker veil, and the help shows the new
     * keys when it comes back.
     */
    openPlayerKeysSheet(): void {
        if (this.sheetRef) {
            return;
        }

        const sheetRef = this.dialog.open(WorkspacePlayerKeysSheetComponent, {
            width: '900px',
            maxWidth: 'calc(100vw - 32px)',
            height: '700px',
            maxHeight: 'calc(100vh - 32px)',
            panelClass: 'player-keys-sheet-panel',
            backdropClass: 'player-keys-sheet-backdrop',
            autoFocus: 'first-tabbable',
        });

        this.sheetRef = sheetRef;
        sheetRef
            .afterClosed()
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(() => {
                this.sheetRef = null;
            });
    }

    private playerKeys(): PlayerKeyBindings | undefined {
        return this.injector.get(SettingsStore).playerKeyBindings?.();
    }

    private handleKeydown(event: KeyboardEvent): void {
        if (
            this.handleWindowFullscreenToggle(event) ||
            this.handleReloadShortcut(event) ||
            this.handleZoomShortcut(event)
        ) {
            return;
        }

        if (
            isTypingInInput(event) ||
            !isKeyboardShortcutHelpTrigger(event) ||
            this.modalCover.covered()
        ) {
            return;
        }

        event.preventDefault();
        this.openShortcutsDialog();
    }

    /**
     * Alt+← (Cmd+[ on macOS) runs the header's Back through
     * `WorkspaceBackGesturesService`. It listens in the capture phase and
     * stops a chord that runs Back there, so a focused carousel, tab list or
     * player cannot also read it as a plain arrow. While a dialog, menu, the
     * phone drawer or a fullscreen player is up the chord is swallowed but
     * still reaches them. Not while typing, where Alt/Option arrows move by
     * word. A held chord runs Back once: its repeats follow the first press
     * until a key is released, so after a press that ran Back they are
     * swallowed even when the page it reached has no Back left, and the
     * browser cannot step again. Without a Back the chord stays the
     * browser's.
     */
    private handleBackShortcut(event: KeyboardEvent): void {
        if (
            event.defaultPrevented ||
            isTypingInInput(event) ||
            !isWorkspaceBackShortcut(event, {
                isMac: this.getShortcutPlatform() === 'mac',
            })
        ) {
            return;
        }

        let result: WorkspaceBackGestureResult;
        if (event.repeat) {
            result = this.heldBackChord ?? 'none';
        } else {
            result = this.backGestures.goBack('keyboard');
            this.heldBackChord = result;
        }
        if (result === 'none') {
            return;
        }

        event.preventDefault();
        if (result === 'back') {
            event.stopPropagation();
        }
    }

    /**
     * F11 toggles OS-level window fullscreen in the desktop app. It is the
     * way out of a fullscreen launch on Windows/Linux, where the title bar is
     * hidden and the window controls hide themselves while fullscreen, so it
     * is deliberately not gated by `isTypingInInput` — F11 is expected to
     * work from any focus. While the player owns HTML-element fullscreen
     * (`document.fullscreenElement`) its own F / Esc are in charge and F11
     * must not yank OS fullscreen out from under it. Without a bridge (PWA)
     * the browser keeps its own F11.
     */
    private handleWindowFullscreenToggle(event: KeyboardEvent): boolean {
        if (
            event.key !== 'F11' ||
            event.repeat ||
            event.ctrlKey ||
            event.metaKey ||
            event.altKey ||
            event.shiftKey
        ) {
            return false;
        }

        const bridge = window.electron;
        if (
            typeof bridge?.toggleFullScreenWindow !== 'function' ||
            document.fullscreenElement
        ) {
            return false;
        }

        event.preventDefault();
        void bridge.toggleFullScreenWindow().catch(() => undefined);
        return true;
    }

    /**
     * F5 reloads the page in the desktop app, as everywhere on Windows
     * (choice C60, Hugo, 18 Nov 2026 at 12:55: « F5 pour rafraîchir la page,
     * mais pas l'intro »): IPTVnator took Reload out of the Windows menu, so
     * F5 did nothing. The page comes back on the screen it was on
     * (`renderer-reload-fallback.ts`), without the intro (`intro-gate.ts`: a
     * reload is not a start), and unsaved settings still ask first
     * (`SettingsUnloadGuardService`, on `beforeunload`). While the intro
     * plays the key is swallowed: nothing cuts it short. Under the loading
     * screen it is swallowed too (choice C195 b, Hugo's yes on 29 Nov 2026 at
     * 15:40; 3B-CHARGEMENT-C194C): a reload there cut the loading, and the
     * screen keeps « Continuer sans attendre » and « Annuler » as its ways
     * out. From any focus, as browsers do; a key
     * another handler consumed is left alone, and without a bridge (PWA) the
     * browser keeps its own F5.
     */
    private handleReloadShortcut(event: KeyboardEvent): boolean {
        if (
            event.key !== 'F5' ||
            event.defaultPrevented ||
            event.repeat ||
            event.ctrlKey ||
            event.metaKey ||
            event.altKey ||
            event.shiftKey ||
            !window.electron
        ) {
            return false;
        }

        event.preventDefault();
        if (!this.startupIntro.playing() && !this.modalCover.held()) {
            this.reloadPage();
        }
        return true;
    }

    /**
     * Cmd/Ctrl and +/−/0 zoom the app (issue #1109). Like F11 this is not
     * gated by `isTypingInInput`: browsers zoom from any focus, and the
     * combination is not one a text field consumes. The bridge steps the
     * frame-bound zoom level itself, so no native menu is needed — Windows
     * and Linux run without one. On macOS the renderer sees the key before
     * the application menu's `zoomIn`/`zoomOut`/`resetZoom` roles do, and
     * `preventDefault()` stops the role from stepping a second time, so one
     * press is one step on every platform. A key another handler already
     * consumed is left alone; without a bridge (PWA) the browser keeps its
     * own zoom.
     */
    private handleZoomShortcut(event: KeyboardEvent): boolean {
        if (event.defaultPrevented) {
            return false;
        }

        const bridge = window.electron;
        if (typeof bridge?.adjustZoomLevel !== 'function') {
            return false;
        }

        const action = resolveZoomShortcutAction(event, {
            isMac: bridge.platform === 'darwin',
        });
        if (!action) {
            return false;
        }

        event.preventDefault();
        try {
            bridge.adjustZoomLevel(action);
        } catch {
            // The frame refused the write; the level on screen is unchanged.
        }
        return true;
    }

    private getShortcutPlatform(): 'mac' | 'other' {
        if (typeof navigator === 'undefined') {
            return 'other';
        }

        const navigatorWithUserAgentData = navigator as Navigator & {
            userAgentData?: { platform?: string };
        };
        const platform =
            navigatorWithUserAgentData.userAgentData?.platform ||
            navigator.userAgent;

        return /Mac|iPhone|iPad|iPod/i.test(platform) ? 'mac' : 'other';
    }
}
