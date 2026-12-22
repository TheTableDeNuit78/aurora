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
}

export const PLAYER_SHORTCUTS_SUSPENDED_SELECTOR =
    '[inert], [data-player-shortcuts-suspended]';

const VISIBLE_TOOLTIP_SELECTOR = '.mat-mdc-tooltip-show';
const OVERLAY_SELECTOR = '.cdk-overlay-container';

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
    private readonly captureListener = (event: KeyboardEvent) =>
        this.escapeUnderTooltip(event);

    attach(handlers: ControlsShortcutHandlers): void {
        this.handlers = handlers;
        ControlsShortcuts.instances.add(this);
        ControlsShortcuts.active ??= this;
        if (typeof document !== 'undefined') {
            document.addEventListener('keydown', this.listener);
            document.addEventListener('keydown', this.captureListener, true);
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
            document.removeEventListener('keydown', this.captureListener, true);
        }
        this.handlers = null;
        ControlsShortcuts.instances.delete(this);
        if (ControlsShortcuts.active === this) {
            ControlsShortcuts.active = ControlsShortcuts.lastAttachedInstance();
        }
    }

    /**
     * A visible tooltip takes Escape on `<body>` and stops it there
     * (Material): with the mouse resting on a button, the first press closed
     * the tooltip alone and left the player's panel open. While one shows,
     * the key is read on its way down, and stopped if it closed something
     * here (one press, one level); otherwise the tooltip has it, as before.
     * Typed inside an overlay (a dialog opened over the player), the key is
     * that overlay's.
     */
    private escapeUnderTooltip(event: KeyboardEvent): void {
        const handlers = this.handlers;
        if (
            event.key !== 'Escape' ||
            !handlers ||
            !document.querySelector(VISIBLE_TOOLTIP_SELECTOR) ||
            (event.target as Element | null)?.closest?.(OVERLAY_SELECTOR) ||
            handlers
                .hostElement?.()
                ?.closest(PLAYER_SHORTCUTS_SUSPENDED_SELECTOR)
        ) {
            return;
        }
        if (handlers.onEscape() === true) {
            event.preventDefault();
            event.stopPropagation();
        }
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

        // Space/K, F, ← →, ↑ ↓, M.
        const action = playerKeyAction(event);
        const owner = ControlsShortcuts.resolvePlaybackOwner();
        if (action === 'play-pause') {
            this.holdPlayPause(event, handlers, owner);
            return;
        }
        if (owner !== this) {
            return;
        }

        switch (action) {
            case 'toggle-fullscreen':
                if (!handlers.canToggleFullscreen()) {
                    return;
                }
                event.preventDefault();
                handlers.toggleFullscreen();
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
                handlers.toggleMute();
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
     * player owned by someone else leaves the key to its owner.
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
        if (owner === this && handlers.canTogglePaused()) {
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
