import { DOCUMENT } from '@angular/common';
import {
    DestroyRef,
    Injectable,
    Injector,
    inject,
    signal,
} from '@angular/core';
import { RouteReuseStrategy, Router } from '@angular/router';
import {
    MiniPlayerBox,
    clampMiniBox,
    defaultMiniBox,
    readMiniBox,
    readMiniViewport,
    saveMiniBox,
} from './mini-player-box';

/**
 * T-TEL-MINI-LECTEUR — the phone's mini-player. One inline player at a time
 * is « the » player: full screen (`full`), small over the app (`mini`), or
 * none (`off`). In mini, its element waits in `.mini-parking`, under `body`,
 * so that its sheet can leave the page while the same `<video>` plays on
 * (the route reuse strategy of `apps/web` keeps the sheet aside meanwhile).
 */
export type MiniPlayerState = 'off' | 'full' | 'mini';

/** What a player lends the service. */
export interface MiniPlayerClient {
    readonly element: HTMLElement;
    /** The player's own close (its sheet's `closed`), when no sheet waits. */
    close(): void;
    seekBy(seconds: number): void;
    togglePlay(): void;
}

/**
 * The app's route strategy, which keeps the mini's sheet aside. The app
 * loads this library lazily and may not import it: the mini connects itself.
 */
export interface MiniPlayerHost {
    connectMiniPlayer(mini: MiniPlayerService): void;
}

export const MINI_PARKING_CLASS = 'mini-parking';
const FULL_ENTRY = 'auroraMiniPlayerFull';
const PARKING_STYLE =
    'position:fixed;inset:0;z-index:90;pointer-events:none;margin:0;padding:0';

/** Our own `history.back()`s still to come: the window outlives a service. */
let ownBacks = 0;
/** The app's one service (root), for `leaveSheet`, called out of injection. */
let runningState: (() => MiniPlayerState) | null = null;

/**
 * A sheet's ‹: its player closes first as before (the PC, a full player),
 * except the phone's mini, which goes on, small, while the sheet leaves
 * (the route reuse strategy keeps it aside). One line in each sheet.
 */
export function leaveSheet(
    navigation: { back(): void },
    playback: { closeInlinePlayer(): void }
): void {
    if (runningState?.() !== 'mini') {
        playback.closeInlinePlayer();
    }
    navigation.back();
}

function isFullEntry(state: unknown): boolean {
    return (
        !!state &&
        typeof state === 'object' &&
        (state as Record<string, unknown>)[FULL_ENTRY] === true
    );
}

@Injectable({ providedIn: 'root' })
export class MiniPlayerService {
    private readonly document = inject(DOCUMENT);
    private readonly injector = inject(Injector);
    private readonly stateSignal = signal<MiniPlayerState>('off');
    private readonly clientSignal = signal<MiniPlayerClient | null>(null);
    private readonly urlSignal = signal<string | null>(null);
    private readonly boxSignal = signal<MiniPlayerBox | null>(null);
    private home: { parent: Node; next: Node | null } | null = null;
    private parking: HTMLElement | null = null;
    /** Set by the route reuse strategy while the sheet waits aside. */
    private parkedRelease: (() => void) | null = null;
    /** The full player's lock: back stays on it (`holdBack`). */
    private backHold: {
        client: MiniPlayerClient;
        url: string;
        blocked: () => void;
    } | null = null;

    readonly state = this.stateSignal.asReadonly();
    readonly client = this.clientSignal.asReadonly();
    /** The sheet's address (`Router.url`) when the player became small. */
    readonly url = this.urlSignal.asReadonly();
    readonly box = this.boxSignal.asReadonly();

    constructor() {
        const view = this.document.defaultView;
        view?.addEventListener('popstate', this.onPopState);
        view?.addEventListener('resize', this.onResize);
        this.document.addEventListener('play', this.onPlay, true);
        const ownState = () => this.state();
        runningState = ownState;
        const host = inject(RouteReuseStrategy, {
            optional: true,
        }) as Partial<MiniPlayerHost> | null;
        host?.connectMiniPlayer?.(this);
        inject(DestroyRef).onDestroy(() => {
            if (runningState === ownState) {
                runningState = null;
            }
            view?.removeEventListener('popstate', this.onPopState);
            view?.removeEventListener('resize', this.onResize);
            this.document.removeEventListener('play', this.onPlay, true);
            this.parking?.remove();
        });
    }

    /** The host element of the player, while there is one. */
    get element(): HTMLElement | null {
        return this.clientSignal()?.element ?? null;
    }

    /** A player came up full screen on a phone: it replaces any other. */
    open(client: MiniPlayerClient): void {
        if (this.clientSignal() === client) {
            return;
        }
        this.close();
        this.clientSignal.set(client);
        this.stateSignal.set('full');
        this.pushFullEntry();
    }

    /** The player is gone (destroyed, or no longer on a phone). */
    release(client: MiniPlayerClient): void {
        if (this.clientSignal() !== client) {
            return;
        }
        const wasFull = this.stateSignal() === 'full';
        this.backHold = null;
        const parked = this.parkedRelease;
        this.parkedRelease = null;
        // Back with its sheet (out of the page if the sheet is): it stops.
        this.unpark(true);
        this.home = null;
        this.clientSignal.set(null);
        this.stateSignal.set('off');
        this.urlSignal.set(null);
        if (wasFull) {
            this.dropFullEntry();
        }
        // Never inside the change detection that is destroying the player.
        if (parked) {
            queueMicrotask(parked);
        }
    }

    /** Full → mini. `fromHistory`: the back gesture already took the entry. */
    shrink(fromHistory = false): boolean {
        if (!this.clientSignal() || this.stateSignal() !== 'full') {
            return false;
        }
        this.urlSignal.set(this.router()?.url ?? null);
        const viewport = readMiniViewport(this.document);
        const kept = readMiniBox(this.storage());
        this.boxSignal.set(
            clampMiniBox(kept ?? defaultMiniBox(viewport), viewport)
        );
        this.stateSignal.set('mini');
        this.park();
        if (!fromHistory) {
            this.dropFullEntry();
        }
        return true;
    }

    /** Mini → full, back on its sheet (opened again if it was left). */
    expand(): void {
        const client = this.clientSignal();
        if (!client || this.stateSignal() !== 'mini') {
            return;
        }
        this.stateSignal.set('full');
        const url = this.urlSignal();
        const router = this.router();
        if (this.unpark(false) || !url || !router) {
            this.pushFullEntry();
            return;
        }
        const settle = (): void => {
            if (this.clientSignal() === client) {
                this.settle();
            }
        };
        router.navigateByUrl(url).then(settle, settle);
    }

    /** The ✕: the player stops, its waiting sheet (if any) is destroyed. */
    close(): void {
        const client = this.clientSignal();
        if (!client) {
            return;
        }
        const parked = !!this.parkedRelease;
        if (!parked) {
            client.close();
        }
        this.release(client);
    }

    /** Full again after the sheet came back: home, and its history entry. */
    settle(): void {
        if (this.stateSignal() !== 'full') {
            return;
        }
        this.unpark(false);
        this.pushFullEntry();
    }

    seekBy(seconds: number): void {
        this.clientSignal()?.seekBy(seconds);
    }

    togglePlay(): void {
        this.clientSignal()?.togglePlay();
    }

    /** The box moved or resized (kept on `save`, at the end of a gesture). */
    moveTo(box: MiniPlayerBox, save = false): void {
        const placed = clampMiniBox(box, readMiniViewport(this.document));
        this.boxSignal.set(placed);
        if (save) {
            saveMiniBox(this.storage(), placed);
        }
    }

    /**
     * The big player locked (3R-TEL-CADENAS-BOUTONS-F5; Hugo, 8 Dec 2026 at
     * 14:35: « les boutons en bas ils ne sont pas verrouillés alors que le
     * but du cadenas c'est de tout verrouiller »): Android's back puts the
     * full entry back and calls `blocked` (the round) instead of making the
     * player small; `null`: back as before. Held here, in the one listener
     * that acts: in Chrome, a window's `popstate` listeners run in the order
     * they were added, capture or not, so a guard added later came too late
     * (seen in a real Chromium, 8 Dec 2026 at 16:31). A back that lands on
     * another address (an entry Chrome skips) goes as before: the router
     * leaves, the player with it.
     */
    holdBack(client: MiniPlayerClient, blocked: (() => void) | null): void {
        const href = this.document.defaultView?.location.href;
        this.backHold =
            blocked && href && this.clientSignal() === client
                ? { client, url: href, blocked }
                : null;
    }

    /** The route reuse strategy keeps the sheet aside (or lets it go). */
    holdParked(release: (() => void) | null): void {
        this.parkedRelease = release;
    }

    /** The player's element into `.mini-parking` (same task: no pause). */
    park(): void {
        const element = this.element;
        const parking = this.ensureParking();
        if (!element || element.parentNode === parking) {
            return;
        }
        if (element.parentNode) {
            this.home = {
                parent: element.parentNode,
                next: element.nextSibling,
            };
        }
        parking.appendChild(element);
        // The parking lets touches through; the player (0 px high) takes its.
        element.style.pointerEvents = 'auto';
    }

    /**
     * The player's element back where its sheet had it. Only when that place
     * is in the page, unless `force` (closing: back with its sheet, to go).
     */
    unpark(force: boolean): boolean {
        const element = this.element;
        const home = this.home;
        if (!element || !home) {
            return !!element && element.parentNode !== this.parking;
        }
        if (element.parentNode !== this.parking) {
            return element.isConnected;
        }
        if (!force && !home.parent.isConnected) {
            return false;
        }
        const next =
            home.next && home.next.parentNode === home.parent
                ? home.next
                : null;
        home.parent.insertBefore(element, next);
        element.style.removeProperty('pointer-events');
        return true;
    }

    private ensureParking(): HTMLElement {
        if (this.parking && this.parking.isConnected) {
            return this.parking;
        }
        const parking = this.document.createElement('div');
        parking.className = MINI_PARKING_CLASS;
        parking.setAttribute('style', PARKING_STYLE);
        this.document.body.appendChild(parking);
        this.parking = parking;
        return parking;
    }

    private router(): Router | null {
        return this.injector.get(Router, null);
    }

    private storage(): Storage | null {
        try {
            return this.document.defaultView?.localStorage ?? null;
        } catch {
            return null;
        }
    }

    /** Full screen on a phone: the back gesture shrinks before it leaves. */
    private pushFullEntry(): void {
        const history = this.document.defaultView?.history;
        if (!history || isFullEntry(history.state)) {
            return;
        }
        const state =
            history.state && typeof history.state === 'object'
                ? history.state
                : {};
        history.pushState({ ...state, [FULL_ENTRY]: true }, '');
    }

    /** No dead entry left behind once the player is no longer full. */
    private dropFullEntry(): void {
        const history = this.document.defaultView?.history;
        if (!history || !isFullEntry(history.state)) {
            return;
        }
        ownBacks += 1;
        history.back();
    }

    private readonly onPopState = (event: PopStateEvent): void => {
        // Ours (the browser's own event, not one a page made up).
        if (event.isTrusted && ownBacks > 0) {
            ownBacks -= 1;
            // Full again before it came (a quick « en grand »): its entry.
            if (this.stateSignal() === 'full') {
                this.pushFullEntry();
            }
            return;
        }
        if (this.stateSignal() === 'full' && !isFullEntry(event.state)) {
            const hold = this.backHold;
            if (
                hold &&
                hold.client === this.clientSignal() &&
                hold.url === this.document.defaultView?.location.href
            ) {
                this.pushFullEntry();
                hold.blocked();
                return;
            }
            this.shrink(true);
        }
    };

    private readonly onResize = (): void => {
        const box = this.boxSignal();
        if (box) {
            this.moveTo(box);
        }
    };

    /** Another film, episode or channel starts: it replaces the mini. */
    private readonly onPlay = (event: Event): void => {
        const target = event.target;
        const element = this.element;
        if (
            this.stateSignal() === 'mini' &&
            element &&
            target instanceof HTMLVideoElement &&
            !element.contains(target)
        ) {
            this.close();
        }
    };
}
