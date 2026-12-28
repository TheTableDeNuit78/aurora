import { DOCUMENT } from '@angular/common';
import {
    DestroyRef,
    Injectable,
    Injector,
    computed,
    inject,
    signal,
} from '@angular/core';
import { NavigationEnd, RouteReuseStrategy, Router } from '@angular/router';
import { OpenPlayerService } from '@iptvnator/services';
import { MiniPlayerObstacles } from '@iptvnator/ui/components/mini-player-keep-clear';
import type { Subscription } from 'rxjs';
import { MiniPlayerBackHold } from './mini-player-back-hold';
import {
    MiniPlayerBox,
    clampMiniBox,
    defaultMiniBox,
    readMiniBox,
    readMiniViewport,
    saveMiniBox,
} from './mini-player-box';
import { MiniDesktopPlace, goesOnSmall } from './mini-player-desktop-place';
import {
    addFullEntry,
    dropFullEntry,
    isFullEntry,
    takeOwnBack,
} from './mini-player-full-entry';
import { createMiniParking } from './mini-player-parking';
import { tellPhoneApp } from './mini-player-phone-app';

export { MINI_PARKING_CLASS } from './mini-player-parking';

/**
 * T-TEL-MINI-LECTEUR — the phone's mini-player. One inline player at a time
 * is « the » player: full screen (`full`), small over the app (`mini`), or
 * none (`off`). In mini, its element waits in `.mini-parking`, under `body`,
 * so that its sheet can leave the page while the same `<video>` plays on
 * (the route reuse strategy of `apps/web` keeps the sheet aside meanwhile).
 *
 * 4b-1 — the PC's mini (`notes/maquettes-validees/mini.html`, frame 1): on a
 * PC, `full` means « in its page » — no history entry of ours; the router's
 * own leaving of that page (‹, the top bar, the mouse's back) makes it the
 * mini, in one of the four corners of the area under the top bar
 * (`mini-player-desktop-box.ts`), when the route strategy tears the page
 * down (`leavePage`). Coming back to the page puts it back in.
 */
export type MiniPlayerState = 'off' | 'full' | 'mini';

/** What a player lends the service. */
export interface MiniPlayerClient {
    readonly element: HTMLElement;
    /**
     * A PC (a mouse: `isDesktopPointer`), read when it opens: its page's
     * leaving makes it small, never the history (4b-1). Absent: a phone.
     */
    readonly desktop?: () => boolean;
    /** A live channel: its stream may stop and start again, never be over. */
    readonly live?: () => boolean;
    /** The player's own close (its sheet's `closed`), when no sheet waits. */
    close(): void;
    seekBy(seconds: number): void;
    togglePlay(): void;
}

/** A mouse as the main pointer: a PC, never a phone. */
export const DESKTOP_POINTER_MEDIA = '(hover: hover) and (pointer: fine)';

/**
 * A PC for the mini (4b-1). A phone (a finger) keeps what it had; no other
 * query is asked (`portal-inline-player-phone.spec.ts`).
 */
export function isDesktopPointer(doc: Document): boolean {
    return (
        doc.defaultView?.matchMedia?.(DESKTOP_POINTER_MEDIA).matches === true
    );
}

/**
 * The app's route strategy, which keeps the mini's sheet aside. The app
 * loads this library lazily and may not import it: the mini connects itself.
 */
export interface MiniPlayerHost {
    connectMiniPlayer(mini: MiniPlayerService): void;
}

/**
 * The app's one service (root), for `leaveSheet`, called out of injection:
 * whether its player goes on once its sheet is left.
 */
let runningKeeps: (() => boolean) | null = null;

/**
 * A sheet's ‹: its player closes first as before (a phone's full player),
 * except the phone's mini, which goes on, small, while the sheet leaves
 * (the route reuse strategy keeps it aside), and a PC's player in its
 * page, which becomes the mini as the router leaves (4b-1). One line in
 * each sheet.
 */
export function leaveSheet(
    navigation: { back(): void },
    playback: { closeInlinePlayer(): void }
): void {
    if (!runningKeeps?.()) {
        playback.closeInlinePlayer();
    }
    navigation.back();
}

@Injectable({ providedIn: 'root' })
export class MiniPlayerService {
    private readonly document = inject(DOCUMENT);
    private readonly injector = inject(Injector);
    private readonly stateSignal = signal<MiniPlayerState>('off');
    private readonly clientSignal = signal<MiniPlayerClient | null>(null);
    private readonly urlSignal = signal<string | null>(null);
    /** The same place again (a page that scrolls) redraws nothing. */
    private readonly boxSignal = signal<MiniPlayerBox | null>(null, {
        equal: (a, b) =>
            a === b ||
            (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width),
    });
    /** The client opened on a PC (`MiniPlayerClient.desktop`). */
    private desktop = false;
    /** A PC player's page, its address kept current while it is in it. */
    private desktopHome: string | null = null;
    private routerEvents: Subscription | null = null;
    private home: { parent: Node; next: Node | null } | null = null;
    private parking: HTMLElement | null = null;
    /** Set by the route reuse strategy while the sheet waits aside. */
    private parkedRelease: (() => void) | null = null;
    /** Set by `leaveInPlace`: the page on screen shows its sheet again. */
    private sheetBack: (() => boolean) | null = null;
    /** The full player's lock: back stays on it (`holdBack`). */
    private readonly backHold = new MiniPlayerBackHold();

    readonly state = this.stateSignal.asReadonly();
    readonly client = this.clientSignal.asReadonly();
    /** The sheet's address (`Router.url`) when the player became small. */
    readonly url = this.urlSignal.asReadonly();
    readonly box = this.boxSignal.asReadonly();
    /**
     * 4b-1 — the PC's mini: its corner and width (`kept`, null on a phone),
     * moved by its picture and sized by its grip.
     */
    readonly pc = new MiniDesktopPlace(
        this.document,
        () => this.storage(),
        (box) => this.boxSignal.set(box),
        () => this.desktop && this.stateSignal() === 'mini',
        inject(MiniPlayerObstacles)
    );

    constructor() {
        const view = this.document.defaultView;
        view?.addEventListener('popstate', this.onPopState);
        view?.addEventListener('resize', this.onResize);
        this.document.addEventListener('play', this.onPlay, true);
        const ownKeeps = () => this.state() === 'mini' || this.page !== null;
        runningKeeps = ownKeeps;
        const host = inject(RouteReuseStrategy, {
            optional: true,
        }) as Partial<MiniPlayerHost> | null;
        host?.connectMiniPlayer?.(this);
        // The shell's loading screen never covers it.
        inject(OpenPlayerService).follow(
            computed(() => this.state() !== 'off')
        );
        tellPhoneApp(() => this.state() === 'full' && this.page === null);
        inject(DestroyRef).onDestroy(() => {
            if (runningKeeps === ownKeeps) {
                runningKeeps = null;
            }
            view?.removeEventListener('popstate', this.onPopState);
            view?.removeEventListener('resize', this.onResize);
            this.document.removeEventListener('play', this.onPlay, true);
            this.routerEvents?.unsubscribe();
            this.parking?.remove();
        });
    }

    /**
     * 4b-1 — the address of the page a PC player plays in, while it does
     * (`full` on a PC); null otherwise. The route strategy compares it with
     * the page the router tears down.
     */
    get page(): string | null {
        return this.desktop &&
            this.stateSignal() === 'full' &&
            this.clientSignal()
            ? this.desktopHome
            : null;
    }

    /**
     * 4b-1 — the router tears the PC player's page down (the route strategy
     * keeps it aside when this answers true): a picture that plays or waits
     * in pause becomes the mini, the same `<video>` going on; « Agrandir »
     * comes back to this address. A player with nothing to show yet, or
     * failed, or a film that is over (C559 1 A: « une vidéo qui joue, ou en
     * pause »), goes with its page, as before.
     */
    leavePage(): boolean {
        const home = this.page;
        const video = this.element?.querySelector('video');
        return (
            home !== null &&
            goesOnSmall(video, this.clientSignal()?.live?.() === true) &&
            this.shrink(true, home)
        );
    }

    /**
     * A sheet of `page` closes and no route is left (a title a collection
     * shows in place of its list): its player goes on small, as when the
     * router leaves. True: the sheet has to wait, alive; `back` shows it
     * again for « Agrandir » (false: its page is not on screen either).
     */
    leaveInPlace(page: Element, back: () => boolean): boolean {
        const element = this.element;
        const place =
            element?.parentNode === this.parking ? this.home?.parent : element;
        // Another page's player: this sheet closes, that one goes on.
        if (!place || !page.contains(place)) {
            return false;
        }
        if (this.page !== null) {
            this.leavePage();
        }
        if (this.stateSignal() !== 'mini') {
            return false;
        }
        this.sheetBack = back;
        return true;
    }

    /** The host element of the player, while there is one. */
    get element(): HTMLElement | null {
        return this.clientSignal()?.element ?? null;
    }

    /**
     * A player came up full screen on a phone, or in its page on a PC: it
     * replaces any other.
     */
    open(client: MiniPlayerClient): void {
        if (this.clientSignal() === client) {
            return;
        }
        this.close();
        this.desktop = client.desktop?.() === true;
        this.clientSignal.set(client);
        this.stateSignal.set('full');
        if (this.desktop) {
            this.followPage();
        } else {
            this.pushFullEntry();
        }
    }

    /** The player is gone (destroyed, or no longer on a phone). */
    release(client: MiniPlayerClient): void {
        if (this.clientSignal() !== client) {
            return;
        }
        const wasFull = this.stateSignal() === 'full';
        this.backHold.drop();
        this.sheetBack = null;
        const parked = this.parkedRelease;
        this.parkedRelease = null;
        // Back with its sheet (out of the page if the sheet is): it stops.
        this.unpark(true);
        this.home = null;
        this.clientSignal.set(null);
        this.stateSignal.set('off');
        this.urlSignal.set(null);
        this.pc.clear();
        const wasDesktop = this.desktop;
        this.desktop = false;
        this.desktopHome = null;
        if (wasFull && !wasDesktop) {
            dropFullEntry(this.document.defaultView?.history);
        }
        // Never inside the change detection that is destroying the player.
        if (parked) {
            queueMicrotask(parked);
        }
    }

    /**
     * Full → mini. `fromHistory`: the back gesture already took the entry.
     * `url`: the page to come back to, when the router already left it.
     */
    shrink(fromHistory = false, url?: string): boolean {
        if (!this.clientSignal() || this.stateSignal() !== 'full') {
            return false;
        }
        this.urlSignal.set(url ?? this.router()?.url ?? null);
        if (this.desktop) {
            this.pc.open();
        } else {
            this.placeOnPhone();
        }
        this.stateSignal.set('mini');
        this.park();
        if (!fromHistory) {
            dropFullEntry(this.document.defaultView?.history);
        }
        return true;
    }

    /** Mini → full, back on its sheet (opened again if it was left). */
    expand(): void {
        const client = this.clientSignal();
        if (!client || this.stateSignal() !== 'mini') {
            return;
        }
        this.pc.stop();
        this.stateSignal.set('full');
        if (this.sheetBack?.()) {
            return;
        }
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

    /**
     * Full again after the sheet came back: home, and its history entry.
     * On a PC, a page the router brings back by any way (the browser's back,
     * a link) takes its mini back in (4b-1).
     */
    settle(): void {
        if (
            this.desktop &&
            this.stateSignal() === 'mini' &&
            this.unpark(false)
        ) {
            this.pc.stop();
            this.stateSignal.set('full');
            this.desktopHome = this.urlSignal() ?? this.router()?.url ?? null;
            return;
        }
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
        this.backHold.drop();
        if (blocked && href && this.clientSignal() === client) {
            this.backHold.set(client, href, blocked);
        }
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
        if (!this.parking?.isConnected) {
            this.parking = createMiniParking(this.document);
        }
        return this.parking;
    }

    private router(): Router | null {
        return this.injector.get(Router, null);
    }

    /**
     * A PC player's page: its address now, then after each navigation that
     * keeps it (Direct's categories, a query) — the strategy reads it while
     * the router already shows the next address.
     */
    private followPage(): void {
        const router = this.router();
        this.desktopHome = router?.url ?? null;
        if (!router || this.routerEvents) {
            return;
        }
        this.routerEvents = router.events.subscribe((event) => {
            if (event instanceof NavigationEnd && this.page !== null) {
                this.desktopHome = router.url;
            }
        });
    }

    private storage(): Storage | null {
        try {
            return this.document.defaultView?.localStorage ?? null;
        } catch {
            return null;
        }
    }

    /**
     * Full screen on a phone: the back gesture shrinks before it leaves.
     * Never on a PC: its back leaves the page, the router makes the mini.
     */
    private pushFullEntry(): void {
        if (!this.desktop) {
            addFullEntry(this.document.defaultView?.history);
        }
    }

    private readonly onPopState = (event: PopStateEvent): void => {
        // Ours (the browser's own event, not one a page made up).
        if (takeOwnBack(event)) {
            // Full again before it came (a quick « en grand »): its entry.
            if (this.stateSignal() === 'full') {
                this.pushFullEntry();
            }
            return;
        }
        // A PC's back is the router's: it leaves the page (`leavePage`).
        if (this.desktop) {
            return;
        }
        if (this.stateSignal() === 'full' && !isFullEntry(event.state)) {
            const blocked = this.backHold.at(
                this.clientSignal(),
                this.document.defaultView?.location.href
            );
            if (blocked) {
                this.pushFullEntry();
                blocked();
                return;
            }
            this.shrink(true);
        }
    };

    private readonly onResize = (): void => {
        if (this.pc.refit()) {
            return;
        }
        if (this.boxSignal() && !this.desktop) {
            this.placeOnPhone();
            // The bottom bar comes back just after an upright turn: the
            // frame that shows it places the mini above it.
            this.document.defaultView?.requestAnimationFrame(() => {
                if (this.boxSignal() && !this.desktop) {
                    this.placeOnPhone();
                }
            });
        }
    };

    /**
     * The phone's mini where it belongs on this screen: its kept place, else
     * bottom right. Worked out again at every turn: left from the full
     * screen, it opens on a phone still turned, and that place (240 px,
     * halfway up once upright) must not stay.
     */
    private placeOnPhone(): void {
        const viewport = readMiniViewport(this.document);
        const box = readMiniBox(this.storage()) ?? defaultMiniBox(viewport);
        this.boxSignal.set(clampMiniBox(box, viewport));
    }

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
