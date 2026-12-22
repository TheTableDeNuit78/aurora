import {
    currentPlayerKeyBindings,
    playerKeyAction,
} from '@iptvnator/portal/shared/util';
import { PLAYER_SHORTCUTS_SUSPENDED_SELECTOR } from '../player-controls/controls-shortcuts';

const ARROW_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

export interface EmbeddedMpvShortcutHandlers {
    isAvailable: () => boolean;
    /**
     * The player's host element, used to yield document shortcuts to an
     * owning surface such as a modal drawer or the programme guide.
     */
    hostElement?: () => HTMLElement | null;
    /**
     * While true, arrow keys stop seeking/adjusting volume — an open dock
     * chip panel owns them for chip navigation instead.
     */
    arrowKeysBlocked?: () => boolean;
    onEscape: () => void;
    togglePaused: () => void;
    toggleFullscreen: () => void;
    seekBy: (deltaSeconds: number) => void;
    adjustVolume: (delta: number) => void;
    toggleMute: () => void;
}

export class EmbeddedMpvShortcuts {
    private handlers: EmbeddedMpvShortcutHandlers | null = null;
    private readonly listener = (event: KeyboardEvent) => this.handle(event);

    attach(handlers: EmbeddedMpvShortcutHandlers): void {
        this.handlers = handlers;
        if (typeof document !== 'undefined') {
            document.addEventListener('keydown', this.listener);
        }
    }

    detach(): void {
        if (typeof document !== 'undefined') {
            document.removeEventListener('keydown', this.listener);
        }
        this.handlers = null;
    }

    private handle(event: KeyboardEvent): void {
        const handlers = this.handlers;
        if (!handlers) {
            return;
        }

        if (
            handlers
                .hostElement?.()
                ?.closest(PLAYER_SHORTCUTS_SUSPENDED_SELECTOR)
        ) {
            return;
        }

        if (event.key === 'Escape') {
            handlers.onEscape();
            return;
        }

        if (this.shouldIgnore(event) || !handlers.isAvailable()) {
            return;
        }

        // An open dock chip panel owns the arrow keys themselves, whichever
        // action they carry; a seek or volume key moved off the arrows
        // keeps working beside it.
        if (
            handlers.arrowKeysBlocked?.() === true &&
            ARROW_KEYS.has(event.key)
        ) {
            return;
        }

        // The keys are the user's (« Tes touches »), IPTVnator's by default:
        // Space/K, F, ← →, ↑ ↓, M.
        switch (playerKeyAction(event, currentPlayerKeyBindings())) {
            case 'play-pause':
                event.preventDefault();
                handlers.togglePaused();
                return;
            case 'toggle-fullscreen':
                event.preventDefault();
                handlers.toggleFullscreen();
                return;
            case 'seek-back':
                event.preventDefault();
                handlers.seekBy(-5);
                return;
            case 'seek-forward':
                event.preventDefault();
                handlers.seekBy(5);
                return;
            case 'volume-up':
                event.preventDefault();
                handlers.adjustVolume(0.05);
                return;
            case 'volume-down':
                event.preventDefault();
                handlers.adjustVolume(-0.05);
                return;
            case 'mute-audio':
                event.preventDefault();
                handlers.toggleMute();
                return;
        }
    }

    private shouldIgnore(event: KeyboardEvent): boolean {
        const target = event.target as HTMLElement | null;
        if (!target) {
            return false;
        }
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
            return true;
        }
        return target.isContentEditable;
    }
}
