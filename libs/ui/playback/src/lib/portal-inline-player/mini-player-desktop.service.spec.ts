import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { MiniPlayerObstacles } from '@iptvnator/ui/components/mini-player-keep-clear';
import { historySettled } from './history.spec-helpers';
import {
    MINI_DESKTOP_STORAGE_KEY,
    miniDesktopHeight,
} from './mini-player-desktop-box';
import {
    DESKTOP_POINTER_MEDIA,
    MiniPlayerClient,
    MiniPlayerService,
    isDesktopPointer,
    leaveSheet,
} from './mini-player.service';

@Component({ template: '' })
class PageStub {}

/** jsdom's media never loads: `readyState` set by hand (2, a picture). */
function setReadyState(video: HTMLVideoElement, readyState: number): void {
    Object.defineProperty(video, 'readyState', {
        configurable: true,
        value: readyState,
    });
}

/** At its end, a film keeps its last picture: `readyState` stays at 2. */
function setEnded(video: HTMLVideoElement, ended: boolean): void {
    Object.defineProperty(video, 'ended', { configurable: true, value: ended });
}

function fakePlayer(desktop = true): MiniPlayerClient & {
    close: jest.Mock;
    video: HTMLVideoElement;
} {
    const element = document.createElement('app-portal-inline-player');
    const video = element.appendChild(document.createElement('video'));
    setReadyState(video, 2);
    return {
        element,
        video,
        desktop: () => desktop,
        close: jest.fn(),
        seekBy: jest.fn(),
        togglePlay: jest.fn(),
    };
}

function setScreen(width: number, height: number): void {
    for (const [name, value] of [
        ['innerWidth', width],
        ['innerHeight', height],
    ] as const) {
        Object.defineProperty(window, name, {
            configurable: true,
            writable: true,
            value,
        });
    }
}

/**
 * 1280 × 800, no top bar: the bottom right corner at 28 px. Built in each
 * case, never while jest collects them (C441 A: no call to the tested code
 * outside a case).
 */
const bottomRight = () => ({
    x: 1280 - 28 - 392,
    y: 800 - 28 - miniDesktopHeight(392),
    width: 392,
});

describe('MiniPlayerService on a PC (4b-1, the mini one puts where one wants)', () => {
    const screen = { width: window.innerWidth, height: window.innerHeight };
    let service: MiniPlayerService;
    let router: Router;
    let sheet: HTMLElement;
    let player: ReturnType<typeof fakePlayer>;

    beforeEach(async () => {
        setScreen(1280, 800);
        localStorage.removeItem(MINI_DESKTOP_STORAGE_KEY);
        TestBed.configureTestingModule({
            providers: [
                provideRouter([
                    { path: 'films/:id', component: PageStub },
                    { path: 'live/:categoryId', component: PageStub },
                    { path: 'grille', component: PageStub },
                ]),
            ],
        });
        service = TestBed.inject(MiniPlayerService);
        router = TestBed.inject(Router);
        await router.navigateByUrl('/films/5?from=grid');
        sheet = document.body.appendChild(document.createElement('div'));
        player = fakePlayer();
        sheet.appendChild(player.element);
    });

    afterEach(async () => {
        await historySettled();
        const left = service.client();
        if (left) {
            service.release(left);
        }
        sheet.remove();
        TestBed.resetTestingModule();
        localStorage.removeItem(MINI_DESKTOP_STORAGE_KEY);
        setScreen(screen.width, screen.height);
    });

    const rect = (x: number, y: number, width: number): DOMRect =>
        ({ x, y, width, height: 62 }) as DOMRect;

    /** The Settings' save bar, 62 px high, centered at the bottom. */
    function saveBar(x: number, y: number, width: number): HTMLElement {
        const bar = sheet.appendChild(document.createElement('footer'));
        bar.getBoundingClientRect = () => rect(x, y, width);
        return bar;
    }

    it('stands over a bar it would cover, and comes back down once it is gone', async () => {
        service.open(player);
        service.shrink();
        expect(service.box()).toEqual(bottomRight());

        const bar = saveBar(272, 690, 720);
        const release = TestBed.inject(MiniPlayerObstacles).add(bar);
        await Promise.resolve();
        const over = { ...bottomRight(), y: 690 - 12 - miniDesktopHeight(392) };
        expect(service.box()).toEqual(over);
        expect(service.pc.kept()).toEqual({
            corner: 'bottom-right',
            width: 392,
        });

        // Sticky: the page scrolled to its end lifts it.
        bar.getBoundingClientRect = () => rect(272, 660, 720);
        sheet.dispatchEvent(new Event('scroll'));
        expect(service.box()).toEqual({ ...over, y: over.y - 30 });

        release();
        await Promise.resolve();
        expect(service.box()).toEqual(bottomRight());
    });

    it('stays in its corner beside a bar, and is left to the mouse that holds it, then settles clear of it', async () => {
        service.open(player);
        service.shrink();
        const bar = saveBar(40, 690, 700);
        const release = TestBed.inject(MiniPlayerObstacles).add(bar);
        await Promise.resolve();
        expect(service.box()).toEqual(bottomRight());

        service.pc.drag(300, 200);
        const held = service.box();
        bar.getBoundingClientRect = () => rect(272, 690, 720);
        sheet.dispatchEvent(new Event('scroll'));
        expect(service.box()).toEqual(held);

        service.pc.drag(900, 500);
        service.pc.drop();
        expect(service.box()).toEqual({
            ...bottomRight(),
            y: 690 - 12 - miniDesktopHeight(392),
        });
        release();
    });

    it('clears a page it lands on at once, and follows it only while it is small', () => {
        const bar = saveBar(272, 690, 720);
        const release = TestBed.inject(MiniPlayerObstacles).add(bar);
        const read = jest.spyOn(bar, 'getBoundingClientRect');
        service.open(player);
        sheet.dispatchEvent(new Event('scroll'));
        expect(read).not.toHaveBeenCalled();

        service.leavePage();
        expect(service.box()).toEqual({
            ...bottomRight(),
            y: 690 - 12 - miniDesktopHeight(392),
        });
        // The same place again draws nothing again.
        const box = service.box();
        sheet.dispatchEvent(new Event('scroll'));
        expect(service.box()).toBe(box);

        service.settle();
        read.mockClear();
        sheet.dispatchEvent(new Event('scroll'));
        expect(read).not.toHaveBeenCalled();
        release();
    });

    it('is in its page: no history entry of ours, the page’s address known', () => {
        const length = history.length;
        service.open(player);

        expect(service.state()).toBe('full');
        expect(history.length).toBe(length);
        expect(history.state?.auroraMiniPlayerFull).toBeUndefined();
        expect(service.page).toBe('/films/5?from=grid');
        expect(service.pc.kept()).toBeNull();
    });

    it('becomes the mini as the router leaves its page: the same <video> in .mini-parking, bottom right, 392 px', () => {
        service.open(player);

        expect(service.leavePage()).toBe(true);
        expect(service.state()).toBe('mini');
        expect(service.url()).toBe('/films/5?from=grid');
        expect(service.page).toBeNull();
        expect(
            document.querySelector(
                '.mini-parking app-portal-inline-player video'
            )
        ).toBe(player.video);
        expect(service.pc.kept()).toEqual({
            corner: 'bottom-right',
            width: 392,
        });
        expect(service.box()).toEqual(bottomRight());
        // Its page left by the router, a second leaving does nothing.
        expect(service.leavePage()).toBe(false);
    });

    it('lets a player with nothing to show go with its page: still opening, or failed', () => {
        service.open(player);
        setReadyState(player.video, 1);
        expect(service.leavePage()).toBe(false);
        expect(service.state()).toBe('full');
        expect(player.element.parentElement).toBe(sheet);

        setReadyState(player.video, 4);
        Object.defineProperty(player.video, 'error', {
            configurable: true,
            value: { code: 4 },
        });
        expect(service.leavePage()).toBe(false);
        expect(service.state()).toBe('full');
        // Cut while it plays: failed too.
        Object.defineProperty(player.video, 'error', {
            configurable: true,
            value: { code: 2 },
        });
        const paused = jest.spyOn(player.video, 'paused', 'get');
        paused.mockReturnValue(false);
        expect(service.leavePage()).toBe(false);

        // No <video> at all (the provider sent nothing to play).
        player.video.remove();
        expect(service.leavePage()).toBe(false);
        expect(
            document.querySelector('.mini-parking')?.children.length ?? 0
        ).toBe(0);
    });

    it('keeps a film cut while he had it paused: still a paused film', () => {
        service.open(player);
        setReadyState(player.video, 4);
        Object.defineProperty(player.video, 'error', {
            configurable: true,
            value: { code: 2 },
        });
        expect(player.video.paused).toBe(true);
        expect(service.leavePage()).toBe(true);
        expect(service.state()).toBe('mini');
    });

    it('lets a film that is over go with its page; started again, it is the mini', () => {
        service.open(player);
        setEnded(player.video, true);
        expect(service.leavePage()).toBe(false);
        expect(service.state()).toBe('full');
        expect(player.element.parentElement).toBe(sheet);

        setEnded(player.video, false);
        expect(service.leavePage()).toBe(true);
        expect(service.state()).toBe('mini');
    });

    it('keeps its page’s address through a navigation that keeps the page', async () => {
        await router.navigateByUrl('/live/3');
        service.open(player);
        await router.navigateByUrl('/live/4');

        expect(service.page).toBe('/live/4');
        service.leavePage();
        expect(service.url()).toBe('/live/4');
    });

    it('never answers the browser’s back itself: the router does', async () => {
        service.open(player);
        history.pushState({ other: true }, '');
        const back = new Promise((resolve) =>
            window.addEventListener('popstate', resolve, { once: true })
        );
        history.back();
        await back;

        expect(service.state()).toBe('full');
    });

    it('lets a sheet’s ‹ leave without closing a PC player in its page; a phone’s full player still closes', () => {
        const navigation = { back: jest.fn() };
        const playback = { closeInlinePlayer: jest.fn() };
        service.open(player);
        leaveSheet(navigation, playback);
        expect(playback.closeInlinePlayer).not.toHaveBeenCalled();
        expect(navigation.back).toHaveBeenCalledTimes(1);

        service.release(player);
        const phone = fakePlayer(false);
        sheet.appendChild(phone.element);
        service.open(phone);
        leaveSheet(navigation, playback);
        expect(playback.closeInlinePlayer).toHaveBeenCalledTimes(1);
        service.release(phone);
    });

    it('goes on small when its sheet closes in its own page, and has that page show it again', () => {
        const back = jest.fn(() => true);
        const elsewhere = document.createElement('div');
        service.open(player);
        expect(service.leaveInPlace(elsewhere, back)).toBe(false);
        expect(service.state()).toBe('full');

        setReadyState(player.video, 1);
        expect(service.leaveInPlace(sheet, back)).toBe(false);
        expect(service.state()).toBe('full');

        setReadyState(player.video, 2);
        expect(service.leaveInPlace(sheet, back)).toBe(true);
        expect(service.state()).toBe('mini');
        expect(sheet.contains(player.element)).toBe(false);
        // Small already, it is still this page's, never another's.
        expect(service.leaveInPlace(elsewhere, back)).toBe(false);
        expect(service.leaveInPlace(sheet, back)).toBe(true);

        const navigate = jest.spyOn(router, 'navigateByUrl');
        service.expand();
        expect(back).toHaveBeenCalledTimes(1);
        expect(navigate).not.toHaveBeenCalled();
        service.settle();
        expect(service.state()).toBe('full');
        expect(sheet.contains(player.element)).toBe(true);

        // Its page left too: its address first, as for any other.
        service.leaveInPlace(sheet, () => false);
        sheet.remove();
        service.expand();
        expect(navigate).toHaveBeenCalledWith('/films/5?from=grid');
    });

    it('follows the mouse, aims at the nearest corner, settles there when let go, and keeps it', () => {
        service.open(player);
        service.leavePage();

        service.pc.drag(200, 150);
        expect(service.pc.gesture()).toBe('drag');
        expect(service.pc.aim()).toBe('top-left');
        expect(service.box()).toEqual({ x: 200, y: 150, width: 392 });
        // Never out of the window.
        service.pc.drag(-500, 5000);
        expect(service.box()).toEqual({
            x: 0,
            y: 800 - miniDesktopHeight(392),
            width: 392,
        });
        expect(service.pc.aim()).toBe('bottom-left');

        service.pc.drop();
        expect(service.pc.gesture()).toBeNull();
        expect(service.pc.aim()).toBeNull();
        expect(service.pc.kept()).toEqual({
            corner: 'bottom-left',
            width: 392,
        });
        expect(service.box()).toEqual({
            x: 28,
            y: bottomRight().y,
            width: 392,
        });
        expect(
            JSON.parse(localStorage.getItem(MINI_DESKTOP_STORAGE_KEY) ?? '')
        ).toEqual({ corner: 'bottom-left', width: 392 });
    });

    it('sizes by its grip, its corner kept, saved at the end; the next mini comes back as it was', () => {
        service.open(player);
        service.leavePage();

        service.pc.resize({ corner: 'bottom-right', width: 500 });
        expect(service.pc.gesture()).toBe('resize');
        expect(service.box()).toEqual({
            x: 1280 - 28 - 500,
            y: 800 - 28 - miniDesktopHeight(500),
            width: 500,
        });
        expect(localStorage.getItem(MINI_DESKTOP_STORAGE_KEY)).toBeNull();
        service.pc.resize({ corner: 'bottom-right', width: 500 }, true);
        expect(service.pc.gesture()).toBeNull();

        service.release(player);
        const next = fakePlayer();
        sheet.appendChild(next.element);
        service.open(next);
        service.leavePage();
        expect(service.pc.kept()).toEqual({
            corner: 'bottom-right',
            width: 500,
        });
        service.release(next);
    });

    it('moves only the mini: a player in its page ignores the gestures', () => {
        service.open(player);
        service.pc.drag(10, 10);
        service.pc.resize({ corner: 'top-left', width: 500 });

        expect(service.box()).toBeNull();
        expect(service.pc.gesture()).toBeNull();
    });

    it('fits again when the window changes, in the same corner', () => {
        service.open(player);
        service.leavePage();
        service.pc.resize({ corner: 'bottom-right', width: 700 }, true);

        setScreen(900, 600);
        window.dispatchEvent(new Event('resize'));

        // 60 % of 900 px at most.
        expect(service.pc.kept()).toEqual({
            corner: 'bottom-right',
            width: 540,
        });
        expect(service.box()?.x).toBe(900 - 28 - 540);
    });

    it('takes the player back into its page when the page comes back (the router brought it back)', () => {
        service.open(player);
        service.leavePage();
        service.pc.drag(10, 10);

        service.settle();

        expect(service.state()).toBe('full');
        expect(player.element.parentElement).toBe(sheet);
        expect(service.pc.gesture()).toBeNull();
        expect(service.page).toBe('/films/5?from=grid');
    });

    it('« Agrandir » puts it back in its page, still there, without any history entry', () => {
        const length = history.length;
        service.open(player);
        service.leavePage();

        service.expand();

        expect(service.state()).toBe('full');
        expect(player.element.parentElement).toBe(sheet);
        expect(history.length).toBe(length);
    });

    it('closes on ✕ like the phone’s, and forgets the PC’s place', () => {
        service.open(player);
        service.leavePage();

        service.close();

        expect(player.close).toHaveBeenCalledTimes(1);
        expect(service.state()).toBe('off');
        expect(service.pc.kept()).toBeNull();
        expect(service.page).toBeNull();
    });
});

describe('isDesktopPointer (4b-1)', () => {
    it('is a PC with a mouse as its main pointer, and asks nothing else', () => {
        const asked: string[] = [];
        const doc = (mouse: boolean | null) =>
            ({
                defaultView:
                    mouse === null
                        ? {}
                        : {
                              matchMedia: (query: string) => {
                                  asked.push(query);
                                  return {
                                      matches:
                                          query === DESKTOP_POINTER_MEDIA &&
                                          mouse,
                                  };
                              },
                          },
            }) as unknown as Document;

        expect(isDesktopPointer(doc(true))).toBe(true);
        // A finger (a phone): what it had.
        expect(isDesktopPointer(doc(false))).toBe(false);
        // No matchMedia (a test page): the phone's way, as before.
        expect(isDesktopPointer(doc(null))).toBe(false);
        expect(DESKTOP_POINTER_MEDIA).toBe(
            '(hover: hover) and (pointer: fine)'
        );
        // No other query is ever asked.
        expect(new Set(asked)).toEqual(new Set([DESKTOP_POINTER_MEDIA]));
    });
});
