import { onEscapeUnderTooltip } from '@iptvnator/services';
import { playerKeyAction } from '@iptvnator/portal/shared/util';

export interface ControlsShortcutHandlers {
    isAvailable: () => boolean;
    /**
     * The player's host element, used to opt out of global shortcuts while
     * an ancestor is `inert` (e.g. behind the workspace's phone context
     * drawer) or marked `data-player-shortcuts-suspended` (a host surface
     * that owns the keyboard itself, such as the programme guide with the
     * player docked): both strip the player of keyboard ownership, but
     * document-level keydown listeners still fire, so shortcuts must check
     * it themselves.
     */
    hostElement?: () => HTMLElement | null;
    canTogglePaused: () => boolean;
    canSeek: () => boolean;
    canAdjustVolume: () => boolean;
    canToggleFullscreen: () => boolean;
    /** `true` when it closed something: the key is then used up. */
    onEscape: () => boolean | void;
    togglePaused: () => void;
    toggleFullscreen: () => void;
    seekBy: (deltaSeconds: number) => void;
    adjustVolume: (delta: number) => void;
    toggleMute: () => void;
    /** Missing: a player without picture formats (the old controls). */
    canChangePictureFormat?: () => boolean;
    nextPictureFormat?: () => void;
}

export const PLAYER_SHORTCUTS_SUSPENDED_SELECTOR =
    '[inert], [data-player-shortcuts-suspended]';

const INTERACTIVE_SELECTOR = [
    'a[href]',
    'button',
    'input',
    'select',
    'summary',
    'textarea',
    '[contenteditable]:not([contenteditable="false"])',
    '[role="button"]',
    '[role="checkbox"]',
    '[role="combobox"]',
    '[role="dialog"]',
    '[role="alertdialog"]',
    '[role="link"]',
    '[role="listbox"]',
    '[role^="menuitem"]',
    '[role="option"]',
    '[role="radio"]',
    '[role="slider"]',
    '[role="switch"]',
    '[role="textbox"]',
].join(',');

export class ControlsShortcuts {
    private static readonly instances = new Set<ControlsShortcuts>();
    private static active: ControlsShortcuts | null = null;

    private handlers: ControlsShortcutHandlers | null = null;
    private readonly listener = (event: KeyboardEvent) => this.handle(event);
    private stopEscapeUnderTooltip: (() => void) | null = null;

    attach(handlers: ControlsShortcutHandlers): void {
        this.handlers = handlers;
        ControlsShortcuts.instances.add(this);
        ControlsShortcuts.active ??= this;
        if (typeof document !== 'undefined') {
            document.addEventListener('keydown', this.listener);
            this.stopEscapeUnderTooltip ??= onEscapeUnderTooltip(() =>
                this.closeUnderTooltip()
            );
        }
    }

    activate(): void {
        if (this.handlers) {
            ControlsShortcuts.active = this;
        }
    }

    detach(): void {
        if (typeof document !== 'undefined') {
            document.removeEventListener('keydown', this.listener);
        }
        this.stopEscapeUnderTooltip?.();
        this.stopEscapeUnderTooltip = null;
        this.handlers = null;
        ControlsShortcuts.instances.delete(this);
        if (ControlsShortcuts.active === this) {
            ControlsShortcuts.active = ControlsShortcuts.lastAttachedInstance();
        }
    }

    /**
     * With the mouse resting on a button, its tooltip took the first Escape
     * and left the player's panel open. A player set aside has no say.
     */
    private closeUnderTooltip(): boolean {
        const handlers = this.handlers;
        return (
            handlers !== null &&
            !handlers
                .hostElement?.()
                ?.closest(PLAYER_SHORTCUTS_SUSPENDED_SELECTOR) &&
            handlers.onEscape() === true
        );
    }

    private handle(event: KeyboardEvent): void {
        const handlers = this.handlers;
        if (!handlers) {
            return;
        }

        // If another mounted controls instance already handled this keypress
        // (it calls preventDefault below), don't double-execute it here.
        if (event.defaultPrevented) {
            return;
        }

        // A player inside an inert region is outside the interaction model
        // entirely — a modal surface above it owns the keyboard. The same
        // applies to a host surface that marks its player container
        // `data-player-shortcuts-suspended` (the programme guide docks the
        // player but keeps the arrows, Space and F for itself). This also
        // covers Escape: the surface above decides what Escape means, not
        // the player it obscures or demotes.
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

        if (this.shouldIgnore(event)) {
            return;
        }

        // Space/K, F, ← →, ↑ ↓, M, Z.
        const action = playerKeyAction(event);
        const owner = ControlsShortcuts.resolvePlaybackOwner();
        if (action === 'play-pause') {
            this.holdPlayPause(event, handlers, owner);
            return;
        }
        if (owner !== this) {
            return;
        }

        // A key kept down comes again and again (`repeat`): the jumps and the
        // volume go on, a toggle waits for the next press
        // (3R-TOUCHE-TENUE-LECTEUR-F8).
        switch (action) {
            case 'toggle-fullscreen':
                if (!handlers.canToggleFullscreen()) {
                    return;
                }
                event.preventDefault();
                if (!event.repeat) handlers.toggleFullscreen();
                return;
            case 'seek-back':
                if (!handlers.canSeek()) {
                    return;
                }
                event.preventDefault();
                handlers.seekBy(-5);
                return;
            case 'seek-forward':
                if (!handlers.canSeek()) {
                    return;
                }
                event.preventDefault();
                handlers.seekBy(5);
                return;
            case 'volume-up':
                if (!handlers.canAdjustVolume()) {
                    return;
                }
                event.preventDefault();
                handlers.adjustVolume(0.05);
                return;
            case 'volume-down':
                if (!handlers.canAdjustVolume()) {
                    return;
                }
                event.preventDefault();
                handlers.adjustVolume(-0.05);
                return;
            case 'mute-audio':
                if (!handlers.canAdjustVolume()) {
                    return;
                }
                event.preventDefault();
                if (!event.repeat) handlers.toggleMute();
                return;
            case 'picture-format':
                if (!handlers.canChangePictureFormat?.()) {
                    return;
                }
                event.preventDefault();
                if (!event.repeat) handlers.nextPictureFormat?.();
                return;
        }
    }

    /**
     * 3R-ESPACE-RELAIS (Hugo, #2174: « la barre espace fait encore
     * descendre la page », right after → on an episode whose sound is
     * relayed): while a player is mounted, its play/pause key never scrolls
     * the page. The owner holds it and toggles only when it can (nothing to
     * toggle on an error); with no owner at all (controls hidden behind a
     * playback issue, a relay restarting), the first mounted player holds
     * it and nothing toggles — the others then see it already held. A
     * player owned by someone else leaves the key to its owner. Kept down,
     * it toggles once.
     */
    private holdPlayPause(
        event: KeyboardEvent,
        handlers: ControlsShortcutHandlers,
        owner: ControlsShortcuts | null
    ): void {
        if (owner !== this && owner !== null) {
            return;
        }
        event.preventDefault();
        if (owner === this && !event.repeat && handlers.canTogglePaused()) {
            handlers.togglePaused();
        }
    }

    /**
     * Ignore modified playback keys so app/native shortcuts retain ownership,
     * and ignore events originating from a dialog or interactive control
     * anywhere in the composed path. Escape is handled before this check so
     * it can still close controls popovers while a modifier key is held.
     */
    private shouldIgnore(event: KeyboardEvent): boolean {
        if (event.metaKey || event.ctrlKey || event.altKey) {
            return true;
        }

        const path =
            typeof event.composedPath === 'function'
                ? event.composedPath()
                : [];
        const nodes = path.length > 0 ? path : [event.target];
        return nodes.some((node) => {
            const element = node as HTMLElement | null;
            if (!element || typeof element.tagName !== 'string') {
                return false;
            }
            if (
                typeof element.matches === 'function' &&
                element.matches(INTERACTIVE_SELECTOR)
            ) {
                return true;
            }
            return element.isContentEditable === true;
        });
    }

    private static resolvePlaybackOwner(): ControlsShortcuts | null {
        if (this.active?.handlers?.isAvailable()) {
            return this.active;
        }

        let fallback: ControlsShortcuts | null = null;
        for (const instance of this.instances) {
            if (instance.handlers?.isAvailable()) {
                fallback = instance;
            }
        }
        this.active = fallback;
        return fallback;
    }

    private static lastAttachedInstance(): ControlsShortcuts | null {
        let last: ControlsShortcuts | null = null;
        for (const instance of this.instances) {
            last = instance;
        }
        return last;
    }
}
