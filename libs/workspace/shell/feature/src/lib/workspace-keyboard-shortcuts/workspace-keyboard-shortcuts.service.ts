import { DestroyRef, Injectable, inject } from '@angular/core';
import {
    isTypingInInput,
    isWorkspaceBackShortcut,
} from '@iptvnator/portal/shared/util';
import {
    WorkspaceBackGestureResult,
    WorkspaceBackGesturesService,
} from '../workspace-back-gestures/workspace-back-gestures.service';
import {
    StartupIntroStateService,
    WorkspaceModalCoverService,
} from '@iptvnator/workspace/shell/util';

@Injectable()
export class WorkspaceKeyboardShortcutsService {
    private readonly destroyRef = inject(DestroyRef);
    // Root-provided. F5 must not cut the loading screen short.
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

    constructor() {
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

    private handleKeydown(event: KeyboardEvent): void {
        if (!this.handleWindowFullscreenToggle(event)) {
            this.handleReloadShortcut(event);
        }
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
    private handleReloadShortcut(event: KeyboardEvent): void {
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
            return;
        }

        event.preventDefault();
        if (!this.startupIntro.playing() && !this.modalCover.held()) {
            this.reloadPage();
        }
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
