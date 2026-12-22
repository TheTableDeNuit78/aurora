import { EventEmitter } from 'node:events';
import {
    MEDIA_KEY_PRESSED,
    MEDIA_KEYS_HOLD,
} from '@iptvnator/shared/interfaces';

const mockHandlers = new Map<string, (...args: unknown[]) => unknown>();
const mockAppListeners = new Map<string, () => void>();

jest.mock('electron', () => ({
    app: {
        on: jest.fn((event: string, listener: () => void) => {
            mockAppListeners.set(event, listener);
        }),
    },
    globalShortcut: {
        register: jest.fn(() => true),
        unregister: jest.fn(),
    },
    ipcMain: {
        handle: jest.fn(
            (channel: string, handler: (...args: unknown[]) => unknown) => {
                mockHandlers.set(channel, handler);
            }
        ),
    },
}));

import {
    MediaKeysHold,
    SYSTEM_MEDIA_KEY_ACCELERATORS,
    registerMediaKeysEvents,
    type MediaKeyRegistry,
} from './media-keys.events';

// Idea 38, part B (CHOISIES.md:177-180): the old player took ⏯ ⏭ ⏮ from the
// system only while it played (`media-keys.ts`, `globalShortcut.register`),
// leaving them to other programs the rest of the time. Here, for the embedded
// mpv, whose picture is not a media element of the page.

class FakeRegistry implements MediaKeyRegistry {
    readonly callbacks = new Map<string, () => void>();
    readonly refused = new Set<string>();

    register(accelerator: string, callback: () => void): boolean {
        if (this.refused.has(accelerator)) {
            return false;
        }
        this.callbacks.set(accelerator, callback);
        return true;
    }

    unregister(accelerator: string): void {
        this.callbacks.delete(accelerator);
    }

    press(accelerator: string): void {
        this.callbacks.get(accelerator)?.();
    }
}

class FakePage extends EventEmitter {
    readonly sent: unknown[][] = [];
    destroyed = false;

    send(channel: string, ...args: unknown[]): void {
        this.sent.push([channel, ...args]);
    }

    isDestroyed(): boolean {
        return this.destroyed;
    }
}

const ACCELERATORS = ['MediaPlayPause', 'MediaNextTrack', 'MediaPreviousTrack'];

describe('MediaKeysHold — ⏯ ⏭ ⏮ for the embedded mpv (idea 38, part B)', () => {
    let registry: FakeRegistry;
    let warnings: string[];
    let hold: MediaKeysHold;

    const page = () =>
        new FakePage() as unknown as FakePage &
            Parameters<MediaKeysHold['set']>[0];

    beforeEach(() => {
        registry = new FakeRegistry();
        warnings = [];
        hold = new MediaKeysHold(registry, (message) => warnings.push(message));
    });

    it('takes the three keys while asked, and hands each press to the page', () => {
        const player = page();
        hold.set(player, true);

        expect([...registry.callbacks.keys()].sort()).toEqual(
            [...ACCELERATORS].sort()
        );
        expect(SYSTEM_MEDIA_KEY_ACCELERATORS).toEqual({
            playpause: 'MediaPlayPause',
            nexttrack: 'MediaNextTrack',
            previoustrack: 'MediaPreviousTrack',
        });
        registry.press('MediaPlayPause');
        registry.press('MediaNextTrack');
        registry.press('MediaPreviousTrack');
        expect(player.sent).toEqual([
            [MEDIA_KEY_PRESSED, 'playpause'],
            [MEDIA_KEY_PRESSED, 'nexttrack'],
            [MEDIA_KEY_PRESSED, 'previoustrack'],
        ]);
    });

    it('gives them back to the system when the page lets go, and only then', () => {
        const player = page();
        hold.set(player, true);
        hold.set(player, true);
        expect(hold.held).toHaveLength(3);

        hold.set(page(), false);
        expect(hold.held).toHaveLength(3);

        hold.set(player, false);
        expect(hold.held).toEqual([]);
        expect(registry.callbacks.size).toBe(0);
    });

    it('leaves a key another program holds with it, and keeps the others', () => {
        registry.refused.add('MediaNextTrack');
        hold.set(page(), true);

        expect(hold.held).toEqual(['MediaPlayPause', 'MediaPreviousTrack']);
        expect(warnings).toEqual([
            '[media-keys] MediaNextTrack stays with the program that holds it',
        ]);
    });

    it('gives them back when the page goes, crashes or reloads — not on an in-app route', () => {
        for (const [event, args] of [
            ['destroyed', []],
            ['render-process-gone', [{}, { reason: 'crashed' }]],
            [
                'did-start-navigation',
                [{ isMainFrame: true, isSameDocument: false }],
            ],
        ] as const) {
            const player = page();
            hold.set(player, true);
            player.emit('did-start-navigation', {
                isMainFrame: true,
                isSameDocument: true,
            });
            player.emit('did-start-navigation', {
                isMainFrame: false,
                isSameDocument: false,
            });
            expect(hold.held).toHaveLength(3);

            player.emit(event, ...args);
            expect(hold.held).toEqual([]);
            expect(player.listenerCount('destroyed')).toBe(0);
        }
    });

    it('moves to the last page that asks', () => {
        const first = page();
        const second = page();
        hold.set(first, true);
        hold.set(second, true);

        registry.press('MediaPlayPause');
        expect(first.sent).toEqual([]);
        expect(second.sent).toEqual([[MEDIA_KEY_PRESSED, 'playpause']]);

        hold.set(first, false);
        expect(hold.held).toHaveLength(3);
    });

    it('lets go on a press once the page is gone', () => {
        const player = page();
        hold.set(player, true);
        player.destroyed = true;

        registry.press('MediaPlayPause');

        expect(player.sent).toEqual([]);
        expect(hold.held).toEqual([]);
    });
});

describe('registerMediaKeysEvents', () => {
    beforeEach(() => {
        mockHandlers.clear();
        mockAppListeners.clear();
    });

    it('answers the page through IPC and gives the keys back when the app quits', async () => {
        const registry = new FakeRegistry();
        const hold = registerMediaKeysEvents(
            new MediaKeysHold(registry, () => undefined)
        );
        const handler = mockHandlers.get(MEDIA_KEYS_HOLD);
        const player = new FakePage();
        expect(handler).toBeDefined();

        await handler?.({ sender: player }, true);
        expect(hold.held).toHaveLength(3);
        await handler?.({ sender: player }, 'yes');
        expect(hold.held).toEqual([]);

        await handler?.({ sender: player }, true);
        mockAppListeners.get('will-quit')?.();
        expect(registry.callbacks.size).toBe(0);
    });
});
