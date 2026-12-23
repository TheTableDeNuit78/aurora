import { signal } from '@angular/core';
import {
    InlinePlayerLock,
    LOCK_HINT_MS,
    revealPlayerControls,
} from './inline-player-lock';

// The phone's screen lock (3R-TEL-LECTEUR-VERROU; Hugo, 8 Dec 2026 at
// 03:31-03:32: « verrouiller les commandes du téléphone […] si je clique ou
// si je balaye sur le lecteur »; the mock-up lecteur.html:397-409).

/** A lock whose player is big on a phone while `eligible` says so. */
function lockFor(eligible = signal(true)) {
    return { lock: new InlinePlayerLock(() => eligible()), eligible };
}

/** A player's viewport: the controls' surface, and the error card on demand. */
function viewport(): HTMLElement {
    const root = document.createElement('div');
    const surface = document.createElement('div');
    surface.className = 'html-video-player-shell';
    root.appendChild(surface);
    return root;
}

describe('InlinePlayerLock', () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    it('locks the big player, unlocks it, and locks it again the same way', () => {
        const { lock } = lockFor();
        expect(lock.locked()).toBe(false);
        for (let turn = 0; turn < 3; turn += 1) {
            lock.lock();
            expect(lock.locked()).toBe(true);
            expect(lock.hint()).toBe(false);
            lock.unlock(null);
            expect(lock.locked()).toBe(false);
            expect(lock.hint()).toBe(false);
        }
    });

    it('never locks a player that is not big on a phone', () => {
        const { lock } = lockFor(signal(false));
        lock.lock();
        expect(lock.locked()).toBe(false);
        expect(lock.available()).toBe(false);
    });

    it('falls when the player stops being big, and a player made big again starts unlocked', () => {
        const { lock, eligible } = lockFor();
        lock.lock();
        eligible.set(false);
        expect(lock.locked()).toBe(false);
        eligible.set(true);
        expect(lock.locked()).toBe(false);
        expect(lock.hint()).toBe(false);
    });

    it('release drops the lock, the round and its timer, and shows nothing', () => {
        jest.useFakeTimers();
        const { lock } = lockFor();
        lock.lock();
        lock.touch();
        lock.release();
        expect(lock.locked()).toBe(false);
        expect(lock.hint()).toBe(false);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('shows the round 3 s from a touch: still at 2 999 ms, gone at 3 000 ms', () => {
        jest.useFakeTimers();
        const { lock } = lockFor();
        lock.lock();
        lock.touch();
        expect(lock.hint()).toBe(true);
        jest.advanceTimersByTime(LOCK_HINT_MS - 1);
        expect(lock.hint()).toBe(true);
        jest.advanceTimersByTime(1);
        expect(lock.hint()).toBe(false);
        expect(lock.locked()).toBe(true);
        expect(LOCK_HINT_MS).toBe(3000);
    });

    it('restarts the 3 s on each touch, one timer only', () => {
        jest.useFakeTimers();
        const { lock } = lockFor();
        lock.lock();
        lock.touch();
        jest.advanceTimersByTime(2000);
        lock.touch();
        lock.touch();
        expect(jest.getTimerCount()).toBe(1);
        jest.advanceTimersByTime(2999);
        expect(lock.hint()).toBe(true);
        jest.advanceTimersByTime(1);
        expect(lock.hint()).toBe(false);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('shows nothing on a touch while unlocked, and starts no timer', () => {
        jest.useFakeTimers();
        const { lock } = lockFor();
        lock.touch();
        expect(lock.hint()).toBe(false);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('unlocking hides the round, stops its timer and shows the controls', () => {
        jest.useFakeTimers();
        const { lock } = lockFor();
        const root = viewport();
        const moves: string[] = [];
        root.querySelector('.html-video-player-shell')?.addEventListener(
            'pointermove',
            (event) =>
                moves.push(
                    String((event as PointerEvent).pointerType ?? 'none')
                )
        );
        lock.lock();
        lock.touch();
        lock.unlock(root);
        expect(lock.locked()).toBe(false);
        expect(lock.hint()).toBe(false);
        expect(jest.getTimerCount()).toBe(0);
        // A pointer that is not a touch: the controls reveal on it.
        expect(moves).toHaveLength(1);
        expect(moves[0]).not.toBe('touch');
    });

    it('swallows every event on the locked screen; a press shows the round', () => {
        jest.useFakeTimers();
        const { lock } = lockFor();
        lock.lock();
        const outside = jest.fn();
        const layer = document.createElement('div');
        document.body.appendChild(layer);
        document.body.addEventListener('pointerdown', outside);
        document.body.addEventListener('touchmove', outside);
        layer.addEventListener('pointerdown', (event) => lock.press(event));
        layer.addEventListener('touchmove', (event) => lock.swallow(event));

        const press = new Event('pointerdown', {
            bubbles: true,
            cancelable: true,
        });
        layer.dispatchEvent(press);
        const move = new Event('touchmove', {
            bubbles: true,
            cancelable: true,
        });
        layer.dispatchEvent(move);

        expect(press.defaultPrevented).toBe(true);
        expect(move.defaultPrevented).toBe(true);
        expect(outside).not.toHaveBeenCalled();
        expect(lock.hint()).toBe(true);
        document.body.removeEventListener('pointerdown', outside);
        document.body.removeEventListener('touchmove', outside);
        layer.remove();
    });

    it('falls when the error card shows, and offers no lock while it is there', async () => {
        const { lock } = lockFor();
        const root = viewport();
        const stop = lock.watch(root);
        lock.lock();
        expect(lock.locked()).toBe(true);

        const card = document.createElement('app-playback-diagnostic-panel');
        root.appendChild(card);
        await Promise.resolve();
        expect(lock.locked()).toBe(false);
        expect(lock.available()).toBe(false);
        lock.lock();
        expect(lock.locked()).toBe(false);

        // The card gone (a retry that plays): unlocked, the lock offered.
        card.remove();
        await Promise.resolve();
        expect(lock.available()).toBe(true);
        expect(lock.locked()).toBe(false);
        stop();
    });

    it('reads an error card already there when it starts watching', () => {
        const { lock } = lockFor();
        const root = viewport();
        root.appendChild(
            document.createElement('app-playback-diagnostic-panel')
        );
        const stop = lock.watch(root);
        expect(lock.available()).toBe(false);
        stop();
        expect(lock.available()).toBe(true);
    });

    describe('in the phone app (3.45: it holds the whole phone)', () => {
        const page = globalThis as { AuroraPhone?: unknown };
        let tell: jest.Mock;

        beforeEach(() => {
            tell = jest.fn();
            page.AuroraPhone = { tell };
        });

        afterEach(() => {
            delete page.AuroraPhone;
        });

        it('says it closes, then that it opens, once each', () => {
            const { lock } = lockFor();
            lock.release();
            expect(tell).not.toHaveBeenCalled();
            lock.lock();
            lock.lock();
            lock.touch();
            expect(tell.mock.calls).toEqual([['lock', true]]);
            lock.unlock(null);
            lock.release();
            expect(tell.mock.calls).toEqual([
                ['lock', true],
                ['lock', false],
            ]);
            lock.dispose();
        });

        it('lets the phone go when the error card shows', () => {
            const { lock } = lockFor();
            const root = viewport();
            lock.lock();
            root.appendChild(
                document.createElement('app-playback-diagnostic-panel')
            );
            const stop = lock.watch(root);
            expect(tell).toHaveBeenLastCalledWith('lock', false);
            stop();
        });

        it('lets the phone go when the player goes, still locked', () => {
            const { lock } = lockFor();
            lock.lock();
            lock.dispose();
            expect(tell.mock.calls).toEqual([
                ['lock', true],
                ['lock', false],
            ]);
        });

        it('never holds the phone for a player that is not big', () => {
            const { lock } = lockFor(signal(false));
            lock.lock();
            expect(tell).not.toHaveBeenCalled();
        });
    });

    it('stops its timer when disposed', () => {
        jest.useFakeTimers();
        const { lock } = lockFor();
        lock.lock();
        lock.touch();
        expect(jest.getTimerCount()).toBe(1);
        lock.dispose();
        expect(jest.getTimerCount()).toBe(0);
    });
});

describe('revealPlayerControls', () => {
    it('does nothing without the controls’ surface', () => {
        expect(() =>
            revealPlayerControls(document.createElement('div'))
        ).not.toThrow();
    });
});
