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
import { PausedCut } from './paused-cut';
import type { AskPlaceBeforeRestart } from './place-before-restart';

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

/** The answer read, and what it leads to done. */
async function settle(): Promise<void> {
    for (let turn = 0; turn < 5; turn++) await Promise.resolve();
}

describe('MpegTsLiveRecovery', () => {
    function setup(
        isLive = true,
        askPlace?: AskPlaceBeforeRestart,
        pausedCut?: PausedCut
    ) {
        const timers: Array<{ callback: () => void; delayMs: number }> = [];
        let now = 0;
        let secondsPlayed = 0;
        let quietMs = 0;
        const restart = jest.fn(() => {
            // One watch per engine: the new one has not been silent yet.
            quietMs = 0;
        });
        const onReconnecting = jest.fn();
        const recovery = new MpegTsLiveRecovery({
            isLive: () => isLive,
            restart,
            secondsPlayed: () => secondsPlayed,
            quietMs: () => quietMs,
            onReconnecting,
            askPlace,
            pausedCut,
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
            /** Its connection stays open, and nothing comes. */
            staysSilent: (ms: number) => {
                now += ms;
                quietMs = ms;
            },
        };
    }

    const cutInfo = { code: -1, msg: 'Fetch stream meet Early-EOF' };
    type Test = ReturnType<typeof setup>;
    /** mpegts.js told its media. */
    const told = ({ recovery }: Test) => recovery.markPlaying();
    /** It told nothing: the channel has no sound it knows. */
    const seen = ({ play }: Test) => play(60);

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

    it.each([
        ['was cut', 0, told],
        // DEFAUT-CHAINE-QUI-JOUAIT-FIGEE-SANS-RELANCE.
        ['sent nothing more', 12_000, told],
        // DEFAUT-CHAINE-SANS-SON-COUPEE-FIGEE-F7.
        ['was cut, only its picture seen', 0, seen],
    ])(
        'counts tries from zero again once the stream held ten seconds, then %s',
        (_what, silence, came) => {
            const test = setup();
            const { recovery, runTimers, timers, advance, staysSilent } = test;
            came(test);
            for (let i = 0; i < 5; i++) {
                recovery.handleError(
                    'NetworkError',
                    'UnrecoverableEarlyEof',
                    cutInfo
                );
                runTimers();
                came(test);
            }
            advance(MPEGTS_STABLE_PLAYBACK_MS);
            staysSilent(silence);
            expect(
                recovery.handleError(
                    'NetworkError',
                    'UnrecoverableEarlyEof',
                    cutInfo
                )
            ).toBe(true);
            expect(timers[0].delayMs).toBe(hlsReloadDelayMs(1, false));
        }
    );

    it.each([
        // A short « unavailable » clip: it plays a moment, then ends.
        [
            'a stream that comes back only for a moment',
            2_000,
            0,
            (recovery: MpegTsLiveRecovery) => recovery.handleEnd(),
        ],
        // DEFAUT-CHAINE-QUI-JOUAIT-FIGEE-SANS-RELANCE: its silence is not
        // time it held.
        [
            'one that sends a little, then nothing',
            MPEGTS_STABLE_PLAYBACK_MS - 1,
            12_000,
            (recovery: MpegTsLiveRecovery) =>
                recovery.handleError('NetworkError', 'ConnectingTimeout', {
                    code: -1,
                    msg: 'Nothing received',
                }),
        ],
    ])('keeps counting %s, then gives up', (_what, sent, silence, lost) => {
        const { recovery, restart, runTimers, timers, advance, staysSilent } =
            setup();
        recovery.markPlaying();
        const delays: number[] = [];
        for (let i = 0; i < LIVE_MAX_NETWORK_ATTEMPTS; i++) {
            expect(lost(recovery)).toBe(true);
            delays.push(timers[0].delayMs);
            advance(timers[0].delayMs);
            runTimers();
            recovery.markPlaying();
            advance(sent);
            staysSilent(silence);
        }
        expect(restart).toHaveBeenCalledTimes(LIVE_MAX_NETWORK_ATTEMPTS);
        expect(delays.slice(0, 3)).toEqual([
            hlsReloadDelayMs(1, false),
            hlsReloadDelayMs(2, false),
            hlsReloadDelayMs(3, false),
        ]);
        expect(lost(recovery)).toBe(false);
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

    // 3R-DIRECT-REPREND-PLACE-SANS-DEMANDER-F8: a second stream cuts the
    // first (measured on 22 Dec 2026 at 21:52).
    describe('the place asked before the channel opens again', () => {
        function cutChannel(ask: jest.Mock) {
            const test = setup(true, ask);
            const fail = jest.fn();
            const cutAgain = () =>
                test.recovery.handleError(
                    'NetworkError',
                    'UnrecoverableEarlyEof',
                    cutInfo,
                    fail
                );
            test.recovery.markPlaying();
            // The engine that stopped goes on telling what it played.
            test.play(60);
            expect(cutAgain()).toBe(true);
            return { ...test, fail, cutAgain };
        }

        it.each(['free', 'unknown'])(
            'opens it once the account answered « %s »',
            async (place) => {
                const ask = jest.fn().mockResolvedValue(place);
                const { restart, runTimers, fail } = cutChannel(ask);
                expect(ask).not.toHaveBeenCalled();
                runTimers();
                expect(ask).toHaveBeenCalledTimes(1);
                expect(restart).not.toHaveBeenCalled();
                await settle();
                expect(restart).toHaveBeenCalledTimes(1);
                expect(fail).not.toHaveBeenCalled();
            }
        );

        it('opens nothing over somebody else, and fails once', async () => {
            const ask = jest.fn().mockResolvedValue('full');
            const test = cutChannel(ask);
            test.runTimers();
            await settle();
            expect(test.fail).toHaveBeenCalledTimes(1);

            // The dead engine's late words are the same cut.
            expect(test.cutAgain()).toBe(true);
            expect(test.recovery.handleEnd(test.fail)).toBe(true);
            test.runTimers();
            await settle();
            expect(ask).toHaveBeenCalledTimes(1);
            expect(test.restart).not.toHaveBeenCalled();
            expect(test.fail).toHaveBeenCalledTimes(1);
        });

        it.each([
            ['does not answer', () => Promise.resolve('unreachable')],
            ['cannot be asked', () => Promise.reject(new Error('down'))],
        ])(
            'waits longer and longer while the account %s, then fails',
            async (_what, answer) => {
                const ask = jest.fn(answer);
                const test = cutChannel(ask);
                const delays: number[] = [];
                // Bounded: tries that never end must fail, not hang.
                while (test.timers.length > 0 && delays.length < 99) {
                    delays.push(test.timers[0].delayMs);
                    test.advance(MPEGTS_STABLE_PLAYBACK_MS);
                    test.runTimers();
                    expect(test.recovery.handleEnd(test.fail)).toBe(true);
                    await settle();
                }
                expect(delays).toEqual(
                    Array.from({ length: LIVE_MAX_NETWORK_ATTEMPTS }, (_, i) =>
                        hlsReloadDelayMs(i + 1, false)
                    )
                );
                expect(ask).toHaveBeenCalledTimes(LIVE_MAX_NETWORK_ATTEMPTS);
                // Another address of the account may answer meanwhile.
                expect(test.onReconnecting).toHaveBeenCalledTimes(
                    LIVE_MAX_NETWORK_ATTEMPTS
                );
                expect(test.restart).not.toHaveBeenCalled();
                expect(test.fail).toHaveBeenCalledTimes(1);
            }
        );

        it.each([
            ['told', told],
            ['never told', seen],
        ])(
            'waits too after a long pause, its media %s',
            async (_what, came) => {
                const ask = jest.fn().mockResolvedValue('unreachable');
                const video = document.createElement('video');
                let paused = true;
                const test = setup(
                    true,
                    ask,
                    new PausedCut({ video: () => video, paused: () => paused })
                );
                const [close, fail] = [jest.fn(), jest.fn()];
                came(test);
                test.recovery.rest(close, fail);
                expect(close).toHaveBeenCalledTimes(1);

                paused = false;
                video.dispatchEvent(new Event('play'));
                await settle();
                expect(ask).toHaveBeenCalledTimes(1);
                expect(fail).not.toHaveBeenCalled();
                expect(test.timers).toHaveLength(1);
            }
        );

        it('takes what the engine says during the question in charge', async () => {
            const test = cutChannel(jest.fn().mockResolvedValue('free'));
            test.runTimers();
            expect(test.recovery.handleEnd(test.fail)).toBe(true);
            expect(test.timers).toHaveLength(0);
            await settle();
            expect(test.restart).toHaveBeenCalledTimes(1);
            expect(test.fail).not.toHaveBeenCalled();
        });

        it.each(['free', 'full', 'unreachable'])(
            'does nothing of « %s » once another channel plays',
            async (place) => {
                const test = cutChannel(jest.fn().mockResolvedValue(place));
                test.runTimers();
                test.recovery.dispose();
                await settle();
                expect(test.restart).not.toHaveBeenCalled();
                expect(test.fail).not.toHaveBeenCalled();
                expect(test.timers).toHaveLength(0);
            }
        );

        it('asks nothing for a media error, which lost no connection', () => {
            const ask = jest.fn().mockResolvedValue('full');
            const { recovery, restart, runTimers } = setup(true, ask);
            recovery.markPlaying();
            recovery.handleError('MediaError', 'MediaMSEError', {});
            runTimers();
            expect(restart).toHaveBeenCalledTimes(1);
            expect(ask).not.toHaveBeenCalled();
        });
    });

    it('fails a channel that played and is closed for good, never one that did not play', () => {
        const { recovery, runTimers } = setup();
        const fail = jest.fn();
        recovery.handleEnd(fail);
        expect(fail).not.toHaveBeenCalled();

        recovery.markPlaying();
        for (let i = 0; i < LIVE_MAX_NETWORK_ATTEMPTS; i++) {
            expect(recovery.handleEnd(fail)).toBe(true);
            runTimers();
        }
        expect(fail).not.toHaveBeenCalled();
        expect(recovery.handleEnd(fail)).toBe(false);
        expect(fail).toHaveBeenCalledTimes(1);

        recovery.dispose();
        recovery.handleEnd(fail);
        expect(fail).toHaveBeenCalledTimes(1);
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
