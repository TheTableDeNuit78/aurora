import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';

import type { ExternalPlayerSession } from '@iptvnator/shared/interfaces';
import { XtreamExternalLiveSessions } from './xtream-external-live-sessions.service';

const oldUrl = 'https://example.test/old.ts';
const newUrl = 'https://example.test/new.ts';
const original = {
    playlistId: 'synthetic-playlist',
    categoryId: 1,
    serverUrl: 'https://example.test',
    username: 'synthetic-user',
    password: 'synthetic-secret',
};
const replacement = { ...original, categoryId: 2 };

function session(
    id: string,
    streamUrl: string,
    status: ExternalPlayerSession['status']
): ExternalPlayerSession {
    return {
        id,
        streamUrl,
        status,
        player: 'mpv',
        title: 'Synthetic Channel',
        startedAt: '2026-04-04T10:00:00Z',
        updatedAt: '2026-04-04T10:00:00Z',
        canClose: status === 'opened' || status === 'error',
    };
}

describe('XtreamExternalLiveSessions', () => {
    let guard: XtreamExternalLiveSessions;
    let receive: (value: ExternalPlayerSession) => void;
    let previousElectron: Window['electron'];
    const activeSession = signal<ExternalPlayerSession | null>(null);
    const dismissActiveSession = jest.fn();
    const restoreDismissedSession = jest.fn();
    const restoreDisplacedSession = jest.fn();
    const closeSession = jest.fn(
        async (_session: ExternalPlayerSession) => undefined
    );

    beforeEach(() => {
        previousElectron = window.electron;
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: {
                onExternalPlayerSessionUpdate: (callback: typeof receive) => {
                    receive = callback;
                    return () => undefined;
                },
            },
        });
        closeSession.mockClear();
        dismissActiveSession.mockClear();
        restoreDismissedSession.mockClear();
        restoreDisplacedSession.mockClear();
        activeSession.set(null);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: {
                        closeSession,
                        activeSession,
                        dismissActiveSession,
                        restoreDismissedSession,
                        restoreDisplacedSession,
                    },
                },
            ],
        });
        guard = TestBed.inject(XtreamExternalLiveSessions);
    });

    afterEach(() =>
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: previousElectron,
        })
    );

    // The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): no relock
    // closes or hides an owned session any more.
    it('does not restore the old category when a launch response arrives after a copy switch', () => {
        const { finish, launchId } = guard.begin(original);
        const opened = { ...session('old', oldUrl, 'opened'), launchId };
        receive(opened);
        guard.update(opened, replacement);
        finish(opened);
        expect(guard.state('old')?.source).toBe(replacement);
        expect(closeSession).not.toHaveBeenCalled();
    });

    it('restores the exact surviving player after closing a cancelled switch', async () => {
        const close = jest.fn(async (id: string) =>
            session(id, newUrl, 'closed')
        );
        Object.defineProperty(window.electron, 'closeExternalPlayerSession', {
            value: close,
        });
        const playing = session('synthetic-survivor', oldUrl, 'opened');
        const cancelled = {
            ...session('synthetic-cancelled', newUrl, 'launching'),
            canClose: true,
        };
        guard
            .begin({ ...original, channel: { xtream_id: 101 } })
            .finish(playing);
        guard
            .begin({ ...replacement, channel: { xtream_id: 102 } })
            .finish(cancelled);
        activeSession.set(cancelled);
        await guard.cancelPendingSwitches(original, {
            keep: { channelId: 101, sessionId: playing.id },
        });
        expect(close).toHaveBeenCalledWith(cancelled.id, true);
        expect(restoreDisplacedSession).toHaveBeenCalledWith(
            playing,
            cancelled.id
        );
    });

    it('keeps the next VLC tune waiting for a hidden cancelled launch to exit', async () => {
        const close = jest.fn(() => new Promise(() => undefined));
        Object.defineProperty(window.electron, 'closeExternalPlayerSession', {
            value: close,
        });
        const launch = guard.begin({
            ...replacement,
            channel: { xtream_id: 102 },
        });
        launch.dispatch();
        const prior = {
            ...session('synthetic-cancelled-vlc', newUrl, 'opened'),
            player: 'vlc',
            mediaLoaded: false,
            reuseAvailable: false,
            launchId: launch.launchId,
        } as const;
        receive(prior);
        activeSession.set(prior);
        void guard.cancelPendingSwitches(original);
        expect(close).toHaveBeenCalledWith(prior.id, true);
        expect(guard.state(prior.id)).toBeUndefined();
        const waiting = guard.closeBeforeTune(
            { ...original, channel: { xtream_id: 103 } },
            'vlc',
            undefined,
            () => true
        );
        expect(waiting).toBeDefined();
        const opened = jest.fn();
        void waiting?.then(opened);
        await Promise.resolve();
        expect(opened).not.toHaveBeenCalled();
        receive({ ...prior, status: 'closed', canClose: false });
        await waiting;
        expect(opened).toHaveBeenCalledTimes(1);
        expect(close).toHaveBeenCalledTimes(1);
    });

    it.each([
        'closed',
        'error',
        'closable error',
        'newer launch',
        'already playing',
    ] as const)(
        'only restores a survivor after a terminal replacement that still owns the dock (%s)',
        (outcome) => {
            const playing = session('synthetic-survivor', oldUrl, 'opened');
            const replacing = session(
                'synthetic-switch',
                newUrl,
                outcome === 'already playing' ? 'opened' : 'launching'
            );
            guard
                .begin({ ...original, channel: { xtream_id: 101 } })
                .finish(playing);
            guard
                .begin({ ...replacement, channel: { xtream_id: 102 } })
                .finish(replacing);
            activeSession.set(
                outcome === 'newer launch'
                    ? session('synthetic-newer', newUrl, 'launching')
                    : replacing
            );
            receive({
                ...replacing,
                status:
                    outcome === 'error' || outcome === 'closable error'
                        ? 'error'
                        : 'closed',
                canClose: outcome === 'closable error',
            });
            if (
                outcome === 'closed' ||
                outcome === 'error' ||
                outcome === 'already playing'
            )
                expect(restoreDisplacedSession).toHaveBeenCalledWith(
                    playing,
                    replacing.id
                );
            else expect(restoreDisplacedSession).not.toHaveBeenCalled();
        }
    );

    it('closes the failed idle replacement before restoring the surviving Stop control', async () => {
        const nativeClose = jest.fn(async (id: string) =>
            session(id, newUrl, 'closed')
        );
        Object.defineProperty(window.electron, 'closeExternalPlayerSession', {
            value: nativeClose,
        });
        const playing = session('synthetic-survivor', oldUrl, 'opened');
        const idle = {
            ...session('synthetic-idle', newUrl, 'opened'),
            mediaLoaded: false,
            playbackIdle: true,
        };
        guard
            .begin({ ...original, channel: { xtream_id: 101 } })
            .finish(playing);
        activeSession.set(idle);
        guard
            .begin({ ...replacement, channel: { xtream_id: 102 } })
            .finish(idle);
        expect(nativeClose).toHaveBeenCalledWith(idle.id, true);
        expect(restoreDisplacedSession).not.toHaveBeenCalled();
        expect(dismissActiveSession).not.toHaveBeenCalled();
        await Promise.resolve();
        expect(restoreDisplacedSession).toHaveBeenCalledWith(playing, idle.id);
    });
});
