import {
    hlsReloadDelayMs,
    LIVE_MAX_NETWORK_ATTEMPTS,
    REFUSED_SOURCE_MAX_ATTEMPTS,
} from './hls-fatal-recovery';
import {
    decideMpegTsLiveRecovery,
    MPEGTS_STABLE_PLAYBACK_MS,
    MpegTsLiveRecovery,
} from './mpegts-live-recovery';

/** The values mpegts.js 1.8.2 sends with its ERROR event. */
const cut = {
    event: 'error' as const,
    type: 'NetworkError',
    details: 'UnrecoverableEarlyEof',
};
const base = {
    isLive: true,
    played: true,
    attempts: 0,
    recentMediaRestarts: 0,
};

describe('decideMpegTsLiveRecovery', () => {
    it('restarts a playing live channel the provider cut, at once', () => {
        expect(decideMpegTsLiveRecovery({ ...base, ...cut })).toEqual({
            kind: 'restart',
            delayMs: 0,
        });
    });

    it('restarts a playing live channel the provider closed cleanly', () => {
        expect(decideMpegTsLiveRecovery({ ...base, event: 'end' })).toEqual({
            kind: 'restart',
            delayMs: 0,
        });
    });

    it('leaves a failure before the channel played to the panel, as before', () => {
        for (const event of [
            cut,
            { event: 'end' as const },
            {
                event: 'error' as const,
                type: 'NetworkError',
                details: 'HttpStatusCodeInvalid',
                httpStatus: 403,
            },
        ]) {
            expect(
                decideMpegTsLiveRecovery({ ...base, ...event, played: false })
            ).toEqual({ kind: 'give-up' });
        }
    });

    it('leaves a film to mpegts.js and the panel, as before', () => {
        expect(
            decideMpegTsLiveRecovery({ ...base, ...cut, isLive: false })
        ).toEqual({ kind: 'give-up' });
    });

    it('waits longer each time, and stops after 30 tries', () => {
        expect(
            decideMpegTsLiveRecovery({ ...base, ...cut, attempts: 3 })
        ).toEqual({ kind: 'restart', delayMs: hlsReloadDelayMs(4, false) });
        expect(
            decideMpegTsLiveRecovery({
                ...base,
                ...cut,
                attempts: LIVE_MAX_NETWORK_ATTEMPTS,
            })
        ).toEqual({ kind: 'give-up' });
        expect(
            decideMpegTsLiveRecovery({
                ...base,
                event: 'end',
                attempts: LIVE_MAX_NETWORK_ATTEMPTS,
            })
        ).toEqual({ kind: 'give-up' });
    });

    it('stops sooner when the source itself refuses the channel (4xx)', () => {
        const refused = {
            ...base,
            event: 'error' as const,
            type: 'NetworkError',
            details: 'HttpStatusCodeInvalid',
            httpStatus: 403,
        };
        expect(
            decideMpegTsLiveRecovery({
                ...refused,
                attempts: REFUSED_SOURCE_MAX_ATTEMPTS - 1,
            }).kind
        ).toBe('restart');
        expect(
            decideMpegTsLiveRecovery({
                ...refused,
                attempts: REFUSED_SOURCE_MAX_ATTEMPTS,
            })
        ).toEqual({ kind: 'give-up' });
    });

    it('waits longer for a saturated provider (503, 512, 429)', () => {
        for (const httpStatus of [503, 512, 429]) {
            expect(
                decideMpegTsLiveRecovery({
                    ...base,
                    event: 'error',
                    type: 'NetworkError',
                    details: 'HttpStatusCodeInvalid',
                    httpStatus,
                })
            ).toEqual({ kind: 'restart', delayMs: hlsReloadDelayMs(1, true) });
        }
    });

    it('restarts on a media error, never for a codec or a format the browser lacks', () => {
        const media = {
            ...base,
            event: 'error' as const,
            type: 'MediaError',
        };
        expect(
            decideMpegTsLiveRecovery({ ...media, details: 'MediaMSEError' })
        ).toEqual({ kind: 'restart', delayMs: 0 });
        expect(
            decideMpegTsLiveRecovery({
                ...media,
                details: 'MediaMSEError',
                recentMediaRestarts: 3,
            })
        ).toEqual({ kind: 'give-up' });
        for (const details of ['CodecUnsupported', 'FormatUnsupported']) {
            expect(decideMpegTsLiveRecovery({ ...media, details })).toEqual({
                kind: 'give-up',
            });
        }
        expect(
            decideMpegTsLiveRecovery({
                ...base,
                event: 'error',
                type: 'OtherError',
                details: 'x',
            })
        ).toEqual({ kind: 'give-up' });
    });
});

describe('MpegTsLiveRecovery', () => {
    function setup(isLive = true) {
        const timers: Array<{ callback: () => void; delayMs: number }> = [];
        const restart = jest.fn();
        const onReconnecting = jest.fn();
        let now = 0;
        let secondsPlayed = 0;
        const recovery = new MpegTsLiveRecovery({
            isLive: () => isLive,
            restart,
            secondsPlayed: () => secondsPlayed,
            onReconnecting,
            now: () => now,
            setTimer: (callback, delayMs) => {
                const timer = { callback, delayMs };
                timers.push(timer);
                return timer;
            },
            clearTimer: (handle) => {
                const index = timers.indexOf(handle as (typeof timers)[number]);
                if (index >= 0) timers.splice(index, 1);
            },
        });
        const runTimers = () => {
            for (const timer of timers.splice(0)) timer.callback();
        };
        return {
            recovery,
            restart,
            onReconnecting,
            timers,
            runTimers,
            advance: (ms: number) => (now += ms),
            play: (seconds: number) => (secondsPlayed = seconds),
        };
    }

    const cutInfo = { code: -1, msg: 'Fetch stream meet Early-EOF' };

    it('restarts a live channel that played, instead of the panel', () => {
        const { recovery, restart, runTimers } = setup();
        recovery.markPlaying();
        expect(
            recovery.handleError(
                'NetworkError',
                'UnrecoverableEarlyEof',
                cutInfo
            )
        ).toBe(true);
        expect(restart).not.toHaveBeenCalled();
        runTimers();
        expect(restart).toHaveBeenCalledTimes(1);
    });

    it('restarts a live channel whose stream the provider closed', () => {
        const { recovery, restart, runTimers } = setup();
        recovery.markPlaying();
        expect(recovery.handleEnd()).toBe(true);
        runTimers();
        expect(restart).toHaveBeenCalledTimes(1);
    });

    it('lets the panel show a failure before the channel played', () => {
        const { recovery, timers } = setup();
        expect(
            recovery.handleError('NetworkError', 'HttpStatusCodeInvalid', {
                code: 403,
                msg: 'Forbidden',
            })
        ).toBe(false);
        expect(recovery.handleEnd()).toBe(false);
        expect(timers).toHaveLength(0);
    });

    it('keeps trying a channel that played while a restart fails, then gives up', () => {
        const { recovery, restart, runTimers } = setup();
        recovery.markPlaying();
        for (let i = 0; i < REFUSED_SOURCE_MAX_ATTEMPTS; i++) {
            expect(
                recovery.handleError('NetworkError', 'HttpStatusCodeInvalid', {
                    code: 403,
                })
            ).toBe(true);
            runTimers();
        }
        expect(restart).toHaveBeenCalledTimes(REFUSED_SOURCE_MAX_ATTEMPTS);
        expect(
            recovery.handleError('NetworkError', 'HttpStatusCodeInvalid', {
                code: 403,
            })
        ).toBe(false);
    });

    it('counts tries from zero again once the stream held ten seconds', () => {
        const { recovery, runTimers, timers, advance } = setup();
        recovery.markPlaying();
        for (let i = 0; i < 5; i++) {
            recovery.handleError(
                'NetworkError',
                'UnrecoverableEarlyEof',
                cutInfo
            );
            runTimers();
            recovery.markPlaying();
        }
        advance(MPEGTS_STABLE_PLAYBACK_MS);
        expect(
            recovery.handleError(
                'NetworkError',
                'UnrecoverableEarlyEof',
                cutInfo
            )
        ).toBe(true);
        expect(timers[0].delayMs).toBe(hlsReloadDelayMs(1, false));
    });

    it('keeps counting a stream that comes back only for a moment, then gives up', () => {
        const { recovery, restart, runTimers, timers, advance } = setup();
        recovery.markPlaying();
        const delays: number[] = [];
        for (let i = 0; i < LIVE_MAX_NETWORK_ATTEMPTS; i++) {
            // A short « unavailable » clip: it plays a moment, then ends.
            expect(recovery.handleEnd()).toBe(true);
            delays.push(timers[0].delayMs);
            advance(timers[0].delayMs);
            runTimers();
            recovery.markPlaying();
            advance(2_000);
        }
        expect(restart).toHaveBeenCalledTimes(LIVE_MAX_NETWORK_ATTEMPTS);
        expect(delays.slice(0, 3)).toEqual([
            hlsReloadDelayMs(1, false),
            hlsReloadDelayMs(2, false),
            hlsReloadDelayMs(3, false),
        ]);
        expect(recovery.handleEnd()).toBe(false);
    });

    it('takes a second event in charge while a restart waits, without a second timer', () => {
        const { recovery, timers, restart, runTimers } = setup();
        recovery.markPlaying();
        recovery.handleError('NetworkError', 'UnrecoverableEarlyEof', cutInfo);
        expect(recovery.handleEnd()).toBe(true);
        expect(timers).toHaveLength(1);
        runTimers();
        expect(restart).toHaveBeenCalledTimes(1);
    });

    it('restarts media errors, then gives up past three in thirty seconds', () => {
        const { recovery, runTimers, advance, play } = setup();
        recovery.markPlaying();
        for (let i = 0; i < 3; i++) {
            expect(
                recovery.handleError('MediaError', 'MediaMSEError', {})
            ).toBe(true);
            runTimers();
            recovery.markPlaying();
        }
        expect(recovery.handleError('MediaError', 'MediaMSEError', {})).toBe(
            false
        );
        advance(30_000);
        play(25);
        expect(recovery.handleError('MediaError', 'MediaMSEError', {})).toBe(
            true
        );
    });

    // 3R-MPEGTS-REPRISE-IMAGE-SANS-FIN-F4: a provider that takes 12 s to
    // answer each restart never reached three media errors in 30 s.
    it.each([
        ['gives up on a channel whose picture never comes back', 0, 3],
        ['a few pictures are not a channel that came back', 4.9, 3],
        ['goes on with a channel that plays again each time', 5, 50],
    ])(
        '%s, however slow its restarts (%s s played between two errors)',
        (_what, seconds, restarts) => {
            const { recovery, restart, runTimers, advance, play } = setup();
            recovery.markPlaying();
            while (
                restart.mock.calls.length < 50 &&
                recovery.handleError('MediaError', 'MediaMSEError', {})
            ) {
                runTimers();
                advance(12_000);
                recovery.markPlaying();
                play(seconds);
            }
            expect(restart).toHaveBeenCalledTimes(restarts);
        }
    );

    // C96-2 B, broken by H26-5-1b (ef43e7134): the channel restarted on the
    // dead address 30 times before Direct could try the account's backup.
    it('tells its host each restart a cut or an end takes in charge, never a media error', () => {
        const { recovery, onReconnecting, runTimers } = setup();
        recovery.markPlaying();
        recovery.handleError('NetworkError', 'UnrecoverableEarlyEof', cutInfo);
        expect(onReconnecting).toHaveBeenCalledTimes(1);
        // A second event while the restart waits is the same restart.
        recovery.handleEnd();
        expect(onReconnecting).toHaveBeenCalledTimes(1);
        runTimers();
        recovery.handleEnd();
        expect(onReconnecting).toHaveBeenCalledTimes(2);
        runTimers();
        recovery.markPlaying();
        recovery.handleError('MediaError', 'MediaMSEError', {});
        expect(onReconnecting).toHaveBeenCalledTimes(2);
    });

    it('says nothing when it leaves the failure to the panel', () => {
        const { recovery, onReconnecting } = setup();
        recovery.handleError('NetworkError', 'HttpStatusCodeInvalid', {
            code: 403,
            msg: 'Forbidden',
        });
        recovery.handleEnd();
        expect(onReconnecting).not.toHaveBeenCalled();
    });

    it('lets a host that moves at once drop the restart', () => {
        const restart = jest.fn();
        const timers: Array<() => void> = [];
        const recovery: MpegTsLiveRecovery = new MpegTsLiveRecovery({
            secondsPlayed: () => 0,
            isLive: () => true,
            restart,
            onReconnecting: () => recovery.dispose(),
            setTimer: (callback) => timers.push(callback),
            clearTimer: () => timers.splice(0),
        });
        recovery.markPlaying();
        expect(recovery.handleEnd()).toBe(true);
        expect(timers).toHaveLength(0);
        expect(restart).not.toHaveBeenCalled();
    });

    it('stops everything once disposed (another channel, the player closed)', () => {
        const { recovery, restart, timers } = setup();
        recovery.markPlaying();
        recovery.handleError('NetworkError', 'UnrecoverableEarlyEof', cutInfo);
        recovery.dispose();
        expect(timers).toHaveLength(0);
        expect(restart).not.toHaveBeenCalled();
        expect(recovery.handleEnd()).toBe(false);
    });

    it('leaves a film alone', () => {
        const { recovery } = setup(false);
        recovery.markPlaying();
        expect(
            recovery.handleError(
                'NetworkError',
                'UnrecoverableEarlyEof',
                cutInfo
            )
        ).toBe(false);
    });
});
