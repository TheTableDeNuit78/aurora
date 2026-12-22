import {
    EnvironmentInjector,
    createEnvironmentInjector,
    signal,
    type WritableSignal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    ControlsMediaKeys,
    MEDIA_KEY_SEEK_SECONDS,
    mediaKeysOf,
    type ControlsMediaKeysDeps,
    type MediaKeysControls,
} from './controls-media-keys';
import type { PlayerMediaTitle } from './player-controls.model';

// Idea 38 (CHOISIES.md:177-180): the old player took lecture/pause, suivant
// and précédent from the system while it played (`media-keys.ts`,
// `PlayerHost.tsx:2383-2412`). Here they come through the page's media
// session, which Windows feeds while the player plays.

class FakeMediaSession {
    readonly handlers = new Map<string, MediaSessionActionHandler>();
    metadata: { title?: string; artist?: string } | null = null;
    refuse: string | null = null;

    setActionHandler(
        action: MediaSessionAction,
        handler: MediaSessionActionHandler | null
    ): void {
        if (action === this.refuse) {
            throw new TypeError(`unsupported ${action}`);
        }
        if (handler) {
            this.handlers.set(action, handler);
        } else {
            this.handlers.delete(action);
        }
    }

    press(action: MediaSessionAction): void {
        this.handlers.get(action)?.({ action } as MediaSessionActionDetails);
    }
}

interface Host {
    readonly deps: ControlsMediaKeysDeps;
    readonly enabled: WritableSignal<boolean>;
    readonly title: WritableSignal<PlayerMediaTitle | null>;
    readonly flags: {
        paused: boolean;
        nextEpisode: boolean;
        previousChannel: boolean;
        /** Live, in a list (C151): the host tunes along it. */
        list: boolean;
        seek: boolean;
    };
    readonly calls: string[];
    readonly injector: EnvironmentInjector;
}

describe('ControlsMediaKeys — the keyboard media keys (idea 38)', () => {
    let session: FakeMediaSession;

    beforeAll(() => {
        (globalThis as { MediaMetadata?: unknown }).MediaMetadata = class {
            constructor(init: { title?: string; artist?: string }) {
                Object.assign(this, init);
            }
        };
    });

    afterAll(() => {
        delete (globalThis as { MediaMetadata?: unknown }).MediaMetadata;
    });

    const injectors: EnvironmentInjector[] = [];

    beforeEach(() => {
        session = new FakeMediaSession();
    });

    // The holders are shared by the page: a player left open would leak into
    // the next test.
    afterEach(() => {
        for (const injector of injectors.splice(0)) {
            try {
                injector.destroy();
            } catch {
                // Already closed by the test.
            }
        }
    });

    function host(name = 'player'): Host {
        const enabled = signal(true);
        const title = signal<PlayerMediaTitle | null>({
            primary: 'Timezone News',
        });
        const flags = {
            paused: false,
            nextEpisode: false,
            previousChannel: false,
            list: false,
            seek: true,
        };
        const calls: string[] = [];
        const deps: ControlsMediaKeysDeps = {
            enabled,
            mediaTitle: title,
            isPaused: () => flags.paused,
            togglePlay: () => calls.push(`${name}:toggle`),
            canNextEpisode: () => flags.nextEpisode,
            nextEpisode: () => calls.push(`${name}:next-episode`),
            hasPreviousChannel: () => flags.previousChannel,
            previousChannel: () => calls.push(`${name}:previous-channel`),
            zapChannel: (direction) => {
                if (!flags.list) return false;
                calls.push(`${name}:zap ${direction}`);
                return true;
            },
            canSeek: () => flags.seek,
            seekBy: (seconds) => calls.push(`${name}:seek ${seconds}`),
            session: () => session as unknown as MediaSession,
        };
        const injector = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        injectors.push(injector);
        injector.runInContext(() => new ControlsMediaKeys(deps));
        TestBed.tick();
        return { deps, enabled, title, flags, calls, injector };
    }

    it('answers lecture/pause, suivant and précédent while the controls are on, and names what plays', () => {
        host();

        expect([...session.handlers.keys()].sort()).toEqual([
            'nexttrack',
            'pause',
            'play',
            'previoustrack',
        ]);
        expect(session.metadata).toEqual({
            title: 'Timezone News',
            artist: 'Aurora',
        });
    });

    it('takes nothing from the system while the controls are off', () => {
        const player = host();
        player.enabled.set(false);
        TestBed.tick();

        expect(session.handlers.size).toBe(0);
        expect(session.metadata).toBeNull();

        player.enabled.set(true);
        TestBed.tick();
        expect(session.handlers.size).toBe(4);
    });

    it('gives the keys back when the player closes', () => {
        const player = host();
        player.injector.destroy();

        expect(session.handlers.size).toBe(0);
        expect(session.metadata).toBeNull();
    });

    it('plays when paused and pauses when playing, never the other way', () => {
        const player = host();

        session.press('play');
        session.press('pause');
        player.flags.paused = true;
        session.press('pause');
        session.press('play');

        expect(player.calls).toEqual(['player:toggle', 'player:toggle']);
    });

    it('« suivant » goes to the next episode first', () => {
        const player = host();
        player.flags.nextEpisode = true;
        player.flags.previousChannel = true;

        session.press('nexttrack');

        expect(player.calls).toEqual(['player:next-episode']);
    });

    // C151 (Hugo, 27 Nov 2026 at 02:12: « passer à la prochaine chaîne »;
    // 02:21: « il doit aller à la chaîne d'avant »).
    it('« suivant » and « précédent » zap along the list, live, before the channel last watched', () => {
        const player = host();
        player.flags.list = true;
        player.flags.previousChannel = true;

        session.press('nexttrack');
        session.press('previoustrack');

        expect(player.calls).toEqual([
            'player:zap next',
            'player:zap previous',
        ]);
    });

    it('« suivant » keeps the next episode before any list', () => {
        const player = host();
        player.flags.nextEpisode = true;
        player.flags.list = true;

        session.press('nexttrack');

        expect(player.calls).toEqual(['player:next-episode']);
    });

    it('a list that tunes nothing leaves the key to what comes after it', () => {
        const player = host();
        let asked = 0;
        const withoutChannel: ControlsMediaKeysDeps = {
            ...player.deps,
            zapChannel: () => {
                asked += 1;
                return false;
            },
        };
        const keys = player.injector.runInContext(
            () => new ControlsMediaKeys(withoutChannel)
        );

        keys.next();
        keys.previous();
        player.flags.previousChannel = true;
        keys.next();

        expect(asked).toBe(3);
        expect(player.calls).toEqual([
            'player:seek 15',
            'player:seek -15',
            'player:previous-channel',
        ]);
    });

    it('reads the live host’s list when a key is pressed, and none means none', () => {
        const zapped: string[] = [];
        const controls = {
            channelZap: null,
        } as { channelZap: MediaKeysControls['channelZap'] };
        const deps = mediaKeysOf(controls as unknown as MediaKeysControls);

        expect(deps.zapChannel?.('next')).toBe(false);

        controls.channelZap = {
            zapChannel: (direction) => {
                zapped.push(direction);
                return direction === 'next';
            },
        };
        expect(deps.zapChannel?.('next')).toBe(true);
        expect(deps.zapChannel?.('previous')).toBe(false);
        expect(zapped).toEqual(['next', 'previous']);
    });

    it('« suivant » and « précédent » go back to the channel before, live, without a list', () => {
        const player = host();
        player.flags.previousChannel = true;

        session.press('nexttrack');
        session.press('previoustrack');

        expect(player.calls).toEqual([
            'player:previous-channel',
            'player:previous-channel',
        ]);
    });

    it('otherwise they jump 15 s forward or back', () => {
        const player = host();

        session.press('nexttrack');
        session.press('previoustrack');

        expect(MEDIA_KEY_SEEK_SECONDS).toBe(15);
        expect(player.calls).toEqual(['player:seek 15', 'player:seek -15']);
    });

    it('does nothing where nothing applies (a live channel with no channel before)', () => {
        const player = host();
        player.flags.seek = false;

        session.press('nexttrack');
        session.press('previoustrack');

        expect(player.calls).toEqual([]);
    });

    it('names the episode under the series in the system overlay, and follows the title', () => {
        const player = host();
        player.title.set({ primary: 'Dark', secondary: 'S01E03' });
        TestBed.tick();

        expect(session.metadata).toEqual({ title: 'Dark', artist: 'S01E03' });

        player.title.set(null);
        TestBed.tick();
        expect(session.metadata).toBeNull();
    });

    it('lets the last player opened hold the keys, and the one before take them back', () => {
        const first = host('first');
        const second = host('second');

        session.press('play');
        first.flags.paused = true;
        second.flags.paused = true;
        session.press('play');
        expect(first.calls).toEqual([]);
        expect(second.calls).toEqual(['second:toggle']);

        second.injector.destroy();
        session.press('play');
        expect(first.calls).toEqual(['first:toggle']);
        expect(session.metadata).toEqual({
            title: 'Timezone News',
            artist: 'Aurora',
        });

        first.injector.destroy();
        expect(session.handlers.size).toBe(0);
    });

    it('answers the keys the desktop takes for the embedded mpv, through the controls that hold them', () => {
        expect(ControlsMediaKeys.press('playpause')).toBe(false);
        const first = host('first');
        const second = host('second');
        second.flags.previousChannel = true;

        expect(ControlsMediaKeys.press('playpause')).toBe(true);
        ControlsMediaKeys.press('nexttrack');
        ControlsMediaKeys.press('previoustrack');
        expect(first.calls).toEqual([]);
        expect(second.calls).toEqual([
            'second:toggle',
            'second:previous-channel',
            'second:previous-channel',
        ]);

        second.injector.destroy();
        ControlsMediaKeys.press('nexttrack');
        expect(first.calls).toEqual(['first:seek 15']);
    });

    it('keeps the other keys when the engine refuses one', () => {
        session.refuse = 'previoustrack';
        const player = host();

        expect([...session.handlers.keys()].sort()).toEqual([
            'nexttrack',
            'pause',
            'play',
        ]);
        session.press('nexttrack');
        expect(player.calls).toEqual(['player:seek 15']);
    });
});
