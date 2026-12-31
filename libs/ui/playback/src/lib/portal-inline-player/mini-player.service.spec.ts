import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { OpenPlayerService } from '@iptvnator/services';
import { MiniPlayerObstacles } from '@iptvnator/ui/components/mini-player-keep-clear';
import { historySettled } from './history.spec-helpers';
import {
    MINI_PLAYER_STORAGE_KEY,
    clampMiniBox,
    defaultMiniBox,
    maxMiniWidth,
    readMiniBox,
    resizeMiniBox,
    scaleMiniBox,
} from './mini-player-box';
import {
    MiniPlayerClient,
    MiniPlayerService,
    leaveSheet,
} from './mini-player.service';

function fakePlayer(): MiniPlayerClient & {
    close: jest.Mock;
    video: HTMLVideoElement;
} {
    const element = document.createElement('app-portal-inline-player');
    const video = element.appendChild(document.createElement('video'));
    return {
        element,
        video,
        close: jest.fn(),
        seekBy: jest.fn(),
        togglePlay: jest.fn(),
    };
}

/** The browser's own popstate (a real `history.back()`), awaited. */
function popped(): Promise<void> {
    return new Promise((resolve) =>
        window.addEventListener('popstate', () => resolve(), { once: true })
    );
}

function setScreen(width: number, height: number): void {
    Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        writable: true,
        value: width,
    });
    Object.defineProperty(window, 'innerHeight', {
        configurable: true,
        writable: true,
        value: height,
    });
}

describe('MiniPlayerService (T-TEL-MINI-LECTEUR)', () => {
    const screen = { width: window.innerWidth, height: window.innerHeight };
    let service: MiniPlayerService;
    let sheet: HTMLElement;
    let player: ReturnType<typeof fakePlayer>;

    beforeEach(() => {
        setScreen(390, 844);
        localStorage.removeItem(MINI_PLAYER_STORAGE_KEY);
        TestBed.configureTestingModule({ providers: [provideRouter([])] });
        service = TestBed.inject(MiniPlayerService);
        sheet = document.body.appendChild(document.createElement('div'));
        player = fakePlayer();
        sheet.appendChild(player.element);
    });

    afterEach(async () => {
        // The history outlives the test: every back of ours arrives while
        // the service still listens, and no entry of ours stays on top.
        await historySettled();
        const left = service.client();
        if (left) {
            service.release(left);
            await historySettled();
        }
        sheet.remove();
        TestBed.resetTestingModule();
        if (history.state?.auroraMiniPlayerFull) {
            history.replaceState(null, '');
        }
        localStorage.removeItem(MINI_PLAYER_STORAGE_KEY);
        setScreen(screen.width, screen.height);
    });

    it('goes full with one history entry, then small in .mini-parking with the same <video>, the entry gone', async () => {
        // A back of an earlier case leaves an entry ahead, which a push replaces
        // without growing jsdom's history: a neutral entry of ours first, so the
        // count starts with nothing ahead whatever case ran before.
        history.pushState(null, '');
        const length = history.length;
        service.open(player);
        expect(service.state()).toBe('full');
        expect(history.length).toBe(length + 1);
        expect(history.state.auroraMiniPlayerFull).toBe(true);

        const done = popped();
        expect(service.shrink()).toBe(true);
        await done;
        expect(service.state()).toBe('mini');
        expect(history.state?.auroraMiniPlayerFull).toBeUndefined();
        expect(
            document.querySelector(
                '.mini-parking app-portal-inline-player video'
            )
        ).toBe(player.video);
        // The parking covers the screen (never 0×0), lets touches through.
        const parking = document.querySelector<HTMLElement>('.mini-parking');
        expect(parking?.parentElement).toBe(document.body);
        expect(parking?.style.position).toBe('fixed');
        expect(parking?.style.pointerEvents).toBe('none');
        expect(player.element.style.pointerEvents).toBe('auto');
    });

    it('says a player is open, full or small, until it closes (the loading screen never covers it)', () => {
        const { isOpen } = TestBed.inject(OpenPlayerService);
        expect(isOpen()).toBe(false);
        service.open(player);
        expect(isOpen()).toBe(true);
        service.shrink();
        expect(isOpen()).toBe(true);
        service.close();
        expect(isOpen()).toBe(false);
    });

    it("shrinks on the phone's back gesture while full, and takes nothing more from the history", async () => {
        service.open(player);
        const done = popped();
        history.back();
        await done;
        expect(service.state()).toBe('mini');
        expect(document.querySelector('.mini-parking video')).toBe(
            player.video
        );
        expect(history.state?.auroraMiniPlayerFull).toBeUndefined();
        // In mini, the next back gesture is the router's (the sheet leaves).
        window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
        expect(service.state()).toBe('mini');
    });

    // 3R-TEL-CADENAS-BOUTONS-F5 (Hugo, 8 Dec 2026 at 14:35: « les boutons
    // en bas ils ne sont pas verrouillés alors que le but du cadenas c'est
    // de tout verrouiller »). The lock is held in the service's own listener:
    // in Chrome a later window listener came too late (8 Dec, 16:31).
    it('locked: back keeps the player full on its entry and shows the round, twice in a row', async () => {
        service.open(player);
        const length = history.length;
        const blocked = jest.fn();
        service.holdBack(player, blocked);

        for (let turn = 1; turn <= 2; turn += 1) {
            const done = popped();
            history.back();
            await done;
            await historySettled();
            expect(blocked).toHaveBeenCalledTimes(turn);
            expect(service.state()).toBe('full');
            expect(history.state?.auroraMiniPlayerFull).toBe(true);
            expect(history.length).toBe(length);
            expect(document.querySelector('.mini-parking video')).toBeNull();
            expect(player.element.parentNode).toBe(sheet);
        }
    });

    it('unlocked again: back makes it small as before', async () => {
        service.open(player);
        const blocked = jest.fn();
        service.holdBack(player, blocked);
        service.holdBack(player, null);

        const done = popped();
        history.back();
        await done;
        expect(blocked).not.toHaveBeenCalled();
        expect(service.state()).toBe('mini');
    });

    it('holds only for the player that is there, and forgets the lock when it goes', async () => {
        const blocked = jest.fn();
        // Another player's lock: not this one's.
        service.open(player);
        service.holdBack(fakePlayer(), blocked);
        let done = popped();
        history.back();
        await done;
        expect(service.state()).toBe('mini');

        // Locked, then gone: the next one opens unlocked.
        service.release(player);
        service.open(player);
        service.holdBack(player, blocked);
        const gone = popped();
        service.release(player);
        await gone;
        await historySettled();
        service.open(player);
        done = popped();
        history.back();
        await done;
        expect(blocked).not.toHaveBeenCalled();
        expect(service.state()).toBe('mini');
    });

    // Stryker on L (8 Dec 2026): a lock asked before its player is there is
    // not kept — `open` closes nothing when no player is up, so only
    // `holdBack`'s own check stands between that lock and the next back.
    it('a lock asked before its player opens is not kept: back makes it small as before', async () => {
        const blocked = jest.fn();
        service.holdBack(player, blocked);
        service.open(player);

        const done = popped();
        history.back();
        await done;
        expect(blocked).not.toHaveBeenCalled();
        expect(service.state()).toBe('mini');
    });

    it('locked, a back that lands on another address goes as before (the router leaves; the player small)', async () => {
        const start = location.href;
        service.open(player);
        // The locked entry is not at the address back lands on.
        history.replaceState(history.state, '', '/vod/1/8');
        const blocked = jest.fn();
        service.holdBack(player, blocked);

        const done = popped();
        history.back();
        await done;
        expect(location.href).toBe(start);
        expect(blocked).not.toHaveBeenCalled();
        expect(service.state()).toBe('mini');
    });

    it('shrinks and expands ten times on its sheet: the same <video>, home again, nothing navigates', async () => {
        const navigate = jest.spyOn(TestBed.inject(Router), 'navigateByUrl');
        service.open(player);
        for (let turn = 0; turn < 10; turn += 1) {
            const done = popped();
            service.shrink();
            await done;
            expect(document.querySelector('.mini-parking video')).toBe(
                player.video
            );
            service.expand();
            expect(service.state()).toBe('full');
            expect(player.element.parentElement).toBe(sheet);
            expect(player.element.querySelector('video')).toBe(player.video);
            expect(history.state.auroraMiniPlayerFull).toBe(true);
        }
        expect(navigate).not.toHaveBeenCalled();
        expect(player.element.style.pointerEvents).toBe('');
    });

    it('goes back to the sheet it left when made big again, then home', async () => {
        const router = TestBed.inject(Router);
        jest.spyOn(router, 'url', 'get').mockReturnValue('/xtreams/1/vod/5');
        const navigate = jest
            .spyOn(router, 'navigateByUrl')
            .mockImplementation(async () => {
                document.body.appendChild(sheet);
                return true;
            });
        service.open(player);
        const done = popped();
        service.shrink();
        await done;
        expect(service.url()).toBe('/xtreams/1/vod/5');
        sheet.remove();

        service.expand();
        expect(navigate).toHaveBeenCalledWith('/xtreams/1/vod/5');
        await historySettled();
        expect(service.state()).toBe('full');
        expect(player.element.parentElement).toBe(sheet);
        expect(history.state.auroraMiniPlayerFull).toBe(true);
    });

    it("closes on the ✕ through the player's own close when no sheet is kept aside", async () => {
        service.open(player);
        const done = popped();
        service.shrink();
        await done;
        service.close();
        expect(player.close).toHaveBeenCalledTimes(1);
        expect(service.state()).toBe('off');
        expect(player.element.parentElement).toBe(sheet);
        expect(document.querySelector('.mini-parking video')).toBeNull();
    });

    it('closes when another <video> starts, never for its own', async () => {
        const other = document.body.appendChild(
            document.createElement('video')
        );
        service.open(player);
        // Full: the other one is not the mini's business yet.
        other.dispatchEvent(new Event('play'));
        expect(service.state()).toBe('full');
        const done = popped();
        service.shrink();
        await done;

        player.video.dispatchEvent(new Event('play'));
        expect(service.state()).toBe('mini');
        other.dispatchEvent(new Event('play'));
        expect(service.state()).toBe('off');
        expect(player.close).toHaveBeenCalledTimes(1);
        other.remove();
    });

    it('lets another player replace the one there is', () => {
        const next = fakePlayer();
        service.open(player);
        service.open(next);
        expect(player.close).toHaveBeenCalledTimes(1);
        expect(service.client()).toBe(next);
        expect(service.state()).toBe('full');
    });

    it('takes its history entry back when the player goes while full', async () => {
        service.open(player);
        const done = popped();
        service.release(player);
        await done;
        expect(service.state()).toBe('off');
        expect(history.state?.auroraMiniPlayerFull).toBeUndefined();
    });

    // 3R-MINI-LECTEUR-DEUX-RETOURS-UNE-ENTREE-F2 (the 2, 21 Dec 2026): closed,
    // opened again and closed before its back lands, the player had one full
    // entry and asked for two backs. In jsdom the second lands on nothing and
    // `ownBacks` stays at 1: the next back gesture was taken for ours, the
    // player stayed full; in Chrome it may go one entry further.
    it('asks for one back per full entry, even closed again before the first lands', async () => {
        const back = jest.spyOn(history, 'back');
        try {
            history.pushState(null, '');
            service.open(player);
            service.release(player);
            service.open(player);
            service.release(player);
            await historySettled();
            expect(back).toHaveBeenCalledTimes(1);
            expect(service.state()).toBe('off');
            expect(history.state?.auroraMiniPlayerFull).toBeUndefined();

            // Nothing of ours left on its way: the next back is the user's.
            service.open(player);
            expect(history.state.auroraMiniPlayerFull).toBe(true);
            const done = popped();
            history.back();
            await done;
            expect(service.state()).toBe('mini');
        } finally {
            back.mockRestore();
        }
    });

    it('sits bottom right above the bar by default, the kept place otherwise, put back inside the screen', async () => {
        const bar = document.body.appendChild(
            document.createElement('app-workspace-shell-bottom-bar')
        );
        jest.spyOn(bar, 'getBoundingClientRect').mockReturnValue({
            top: 760,
            height: 84,
        } as DOMRect);
        service.open(player);
        let done = popped();
        service.shrink();
        await done;
        expect(service.box()).toEqual({
            x: 390 - 12 - 212,
            y: 760 - 12 - (212 * 9) / 16,
            width: 212,
        });

        service.moveTo({ x: 10, y: 20, width: 300 }, true);
        expect(
            JSON.parse(localStorage.getItem(MINI_PLAYER_STORAGE_KEY) ?? '')
        ).toEqual({
            x: 10,
            y: 20,
            width: 300,
        });
        service.expand();
        done = popped();
        service.shrink();
        await done;
        expect(service.box()).toEqual({ x: 10, y: 20, width: 300 });

        // Turned: the kept place is put back inside the smaller height.
        setScreen(844, 390);
        window.dispatchEvent(new Event('resize'));
        const turned = service.box();
        expect(turned?.y).toBeLessThanOrEqual(390 - (300 * 9) / 16);
        expect(turned?.x).toBe(10);
        bar.remove();
    });

    it('left from the full screen, the phone turned: upright again, it goes to its own place, above the bar that comes back after', async () => {
        const frame = () =>
            new Promise((resolve) => requestAnimationFrame(resolve));
        const turnTo = (width: number, height: number) => {
            setScreen(width, height);
            window.dispatchEvent(new Event('resize'));
        };
        setScreen(844, 390);
        service.open(player);
        const done = popped();
        service.shrink();
        await done;
        expect(service.box()?.width).toBe(240);

        turnTo(390, 844);
        const bar = document.body.appendChild(
            document.createElement('app-workspace-shell-bottom-bar')
        );
        jest.spyOn(bar, 'getBoundingClientRect').mockReturnValue({
            top: 760,
            height: 84,
        } as DOMRect);
        await frame();
        expect(service.box()).toEqual(
            defaultMiniBox({ width: 390, height: 844, barTop: 760 })
        );

        // Moved by a finger, then turned and back: the finger's place again.
        const placed = { x: 10, y: 600, width: 200 };
        service.moveTo(placed, true);
        turnTo(844, 390);
        await frame();
        expect(service.box()?.y).toBeLessThanOrEqual(390 - (200 * 9) / 16);
        turnTo(390, 844);
        await frame();
        expect(service.box()).toEqual(placed);
        bar.remove();
    });

    it('stands over the bar with « Enregistrer », and goes back to its kept place once it is gone; a finger that holds it is left alone', async () => {
        const kept = { x: 100, y: 700, width: 192 };
        localStorage.setItem(MINI_PLAYER_STORAGE_KEY, JSON.stringify(kept));
        const marks = TestBed.inject(MiniPlayerObstacles);
        const marked = (y: number, mark: '' | 'bar') => {
            const element = sheet.appendChild(document.createElement('div'));
            const read = jest
                .spyOn(element, 'getBoundingClientRect')
                .mockReturnValue({
                    x: 8,
                    y,
                    width: 374,
                    height: 110,
                } as DOMRect);
            return { read, release: marks.add(element, mark) };
        };
        const scrolls = () => sheet.dispatchEvent(new Event('scroll'));
        // A button of a page, which scrolls under it: never in its way.
        const button = marked(690, '');
        const small = async () => {
            const done = popped();
            service.shrink();
            await done;
        };
        service.open(player);
        await small();
        expect(service.box()).toEqual(kept);

        // 192 px wide, 108 high: 12 px over the bar.
        const bar = marked(640, 'bar');
        await Promise.resolve();
        expect(service.box()).toEqual({ ...kept, y: 640 - 12 - 108 });
        expect(readMiniBox(localStorage)).toEqual(kept);

        // Sticky: the page scrolled to its end lifts it.
        const lifted = { x: 8, y: 600, width: 374, height: 110 } as DOMRect;
        bar.read.mockReturnValue(lifted);
        scrolls();
        expect(service.box()).toEqual({ ...kept, y: 600 - 12 - 108 });

        // Under the finger, over the bar; let go there, it stands clear.
        const held = { ...kept, y: 650 };
        service.moveTo(held);
        scrolls();
        expect(service.box()).toEqual(held);
        service.moveTo(held, true);
        expect(service.box()).toEqual({ ...held, y: 600 - 12 - 108 });

        bar.release();
        await Promise.resolve();
        expect(service.box()).toEqual(held);

        // Without a bar, nothing is read; big again, nor with one.
        const stored = jest.spyOn(Storage.prototype, 'getItem');
        scrolls();
        expect(stored).not.toHaveBeenCalled();
        stored.mockRestore();
        service.expand();
        const later = marked(640, 'bar');
        await Promise.resolve();
        scrolls();
        expect(later.read).not.toHaveBeenCalled();

        // A finger still on it as it goes big is forgotten; closed, nothing
        // is read.
        await small();
        service.moveTo(held);
        service.expand();
        await small();
        later.read.mockReturnValue(lifted);
        scrolls();
        expect(service.box()).toEqual({ ...held, y: 600 - 12 - 108 });
        service.release(player);
        later.read.mockClear();
        scrolls();
        expect(later.read).not.toHaveBeenCalled();
        later.release();
        button.release();
    });

    it('falls back to the default place when the kept one cannot be read', async () => {
        localStorage.setItem(MINI_PLAYER_STORAGE_KEY, '{pas du json');
        service.open(player);
        const done = popped();
        service.shrink();
        await done;
        expect(service.box()).toEqual(
            defaultMiniBox({ width: 390, height: 844, barTop: 844 })
        );
    });

    it("leaves a sheet with its player closed as before, except the phone's mini", async () => {
        const navigation = { back: jest.fn() };
        const playback = { closeInlinePlayer: jest.fn() };
        leaveSheet(navigation, playback);
        expect(playback.closeInlinePlayer).toHaveBeenCalledTimes(1);
        expect(navigation.back).toHaveBeenCalledTimes(1);

        service.open(player);
        leaveSheet(navigation, playback);
        expect(playback.closeInlinePlayer).toHaveBeenCalledTimes(2);

        const done = popped();
        service.shrink();
        await done;
        leaveSheet(navigation, playback);
        expect(playback.closeInlinePlayer).toHaveBeenCalledTimes(2);
        expect(navigation.back).toHaveBeenCalledTimes(3);
    });
});

describe('the mini-player box (T-TEL-MINI-LECTEUR)', () => {
    const upright = { width: 390, height: 844, barTop: 770 };
    const turned = { width: 844, height: 390, barTop: 390 };

    it('never leaves the screen, never grows past it', () => {
        expect(clampMiniBox({ x: -50, y: 9000, width: 212 }, upright)).toEqual({
            x: 0,
            y: 844 - (212 * 9) / 16,
            width: 212,
        });
        // Upright: up to the whole width. Turned: nearly the whole screen.
        expect(maxMiniWidth(upright)).toBe(390);
        expect(clampMiniBox({ x: 0, y: 0, width: 2000 }, upright).width).toBe(
            390
        );
        expect(maxMiniWidth(turned)).toBe(((390 - 24) * 16) / 9);
        expect(clampMiniBox({ x: 0, y: 0, width: 10 }, upright).width).toBe(
            160
        );
    });

    it('sizes from the grip (top left still) and from two fingers (middle still)', () => {
        const start = { x: 100, y: 300, width: 200 };
        expect(resizeMiniBox(start, 40, 0, upright)).toEqual({
            x: 100,
            y: 300,
            width: 240,
        });
        expect(resizeMiniBox(start, 0, 9, upright).width).toBe(216);
        const bigger = scaleMiniBox(start, 1.5, upright);
        expect(bigger.width).toBe(300);
        expect(bigger.x + bigger.width / 2).toBe(200);
        expect(bigger.y + (bigger.width * 9) / 32).toBe(300 + (200 * 9) / 32);
    });

    it('reads a kept box, and nothing from what is not one', () => {
        let kept: string | null = null;
        const storage = { getItem: () => kept } as unknown as Storage;
        expect(readMiniBox(storage)).toBeNull();
        kept = '{"x":1,"y":2,"width":200}';
        expect(readMiniBox(storage)).toEqual({ x: 1, y: 2, width: 200 });
        kept = '{"x":"1","y":2,"width":200}';
        expect(readMiniBox(storage)).toBeNull();
        kept = 'null';
        expect(readMiniBox(storage)).toBeNull();
        const throwing = {
            getItem() {
                throw new Error('refusé');
            },
        } as unknown as Storage;
        expect(readMiniBox(throwing)).toBeNull();
        expect(readMiniBox(null)).toBeNull();
    });
});

// The app turns the phone and hides the time on this word alone.
describe('MiniPlayerService in the phone app', () => {
    const page = globalThis as { AuroraPhone?: unknown };
    let tell: jest.Mock;

    const player = (desktop = false): MiniPlayerClient => {
        const made = fakePlayer();
        document.body.appendChild(made.element);
        return { ...made, desktop: () => desktop };
    };

    const start = (): MiniPlayerService => {
        TestBed.configureTestingModule({ providers: [provideRouter([])] });
        return TestBed.inject(MiniPlayerService);
    };
    const settled = () => TestBed.inject(ApplicationRef).tick();

    beforeEach(() => {
        tell = jest.fn();
        page.AuroraPhone = { tell };
    });

    afterEach(async () => {
        await historySettled();
        TestBed.inject(MiniPlayerService).close();
        await historySettled();
        TestBed.resetTestingModule();
        document.body.replaceChildren();
        delete page.AuroraPhone;
    });

    it('tells the app each time the big player comes and goes, once', () => {
        const mini = start();
        settled();
        expect(tell).not.toHaveBeenCalled();

        mini.open(player());
        settled();
        settled();
        expect(tell.mock.calls).toEqual([['player', true]]);

        // Small, the page is on screen again: upright, the time in sight.
        mini.shrink();
        settled();
        expect(tell.mock.calls.slice(1)).toEqual([['player', false]]);

        mini.expand();
        settled();
        mini.close();
        settled();
        expect(tell.mock.calls.slice(2)).toEqual([
            ['player', true],
            ['player', false],
        ]);
    });

    // C417: the lock holds Back whole. The app asks before the gesture, so
    // the history does not move, where a browser has to put the entry back.
    it('locked, gives Back to the lock alone, until it opens or its player goes', () => {
        /** Android's Back (`phone.js`); true: the page took it. */
        const back = () =>
            !window.dispatchEvent(
                new CustomEvent('aurora:app', {
                    cancelable: true,
                    detail: { order: 'takeBack', args: [] },
                })
            );
        const mini = start();
        const big = player();
        mini.open(big);
        const { length, state } = history;
        const blocked = jest.fn();
        mini.holdBack(big, blocked);

        expect(back()).toBe(true);
        expect(back()).toBe(true);
        expect(blocked).toHaveBeenCalledTimes(2);
        expect(mini.state()).toBe('full');
        expect(history.length).toBe(length);
        expect(history.state).toEqual(state);

        mini.holdBack(big, null);
        expect(back()).toBe(false);

        mini.holdBack(big, blocked);
        mini.release(big);
        expect(back()).toBe(false);
        expect(blocked).toHaveBeenCalledTimes(2);
    });

    it('says nothing when a player takes the place of another', () => {
        const mini = start();
        mini.open(player());
        settled();
        mini.open(player());
        settled();
        expect(tell.mock.calls).toEqual([['player', true]]);
    });

    it('says nothing of a player in its page (a mouse), nor in a browser', () => {
        const mini = start();
        mini.open(player(true));
        settled();
        expect(mini.state()).toBe('full');
        expect(tell).not.toHaveBeenCalled();

        mini.close();
        TestBed.resetTestingModule();
        delete page.AuroraPhone;
        const browser = start();
        browser.open(player());
        settled();
        expect(browser.state()).toBe('full');
        expect(tell).not.toHaveBeenCalled();
    });
});
