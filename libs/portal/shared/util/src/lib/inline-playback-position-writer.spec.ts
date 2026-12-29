import { signal } from '@angular/core';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { createInlinePlaybackPositionWriter } from './inline-playback-position-writer';
import type { InlinePlaybackPositionWriter } from './inline-playback-position-writer';

/** Every writer a test made, reset afterwards so none stays hooked on `window`. */
const liveWriters: InlinePlaybackPositionWriter[] = [];

function playbackWithInfo(): ResolvedPortalPlayback {
    return {
        streamUrl: 'http://example.com/movie.mkv',
        title: 'Dune',
        contentInfo: {
            playlistId: 'playlist-1',
            contentXtreamId: 42,
            contentType: 'vod',
        },
    };
}

function setup(initial: ResolvedPortalPlayback | null = playbackWithInfo()) {
    const playback = signal<ResolvedPortalPlayback | null>(initial);
    const save = jest.fn();
    const onSaved = jest.fn();
    const writer = createInlinePlaybackPositionWriter({
        playback,
        save,
        onSaved,
    });
    liveWriters.push(writer);
    return { playback, save, onSaved, writer };
}

/** What closing Aurora's window (or quitting the app) delivers to the page. */
function exitPage(type: 'beforeunload' | 'pagehide' = 'beforeunload') {
    window.dispatchEvent(new Event(type));
}

describe('createInlinePlaybackPositionWriter', () => {
    afterEach(() => {
        for (const writer of liveWriters.splice(0)) writer.reset();
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('writes the first update immediately', () => {
        const { writer, save, onSaved } = setup();

        writer.handleTimeUpdate({ currentTime: 12.7, duration: 100.2 });

        expect(save).toHaveBeenCalledWith('playlist-1', {
            playlistId: 'playlist-1',
            contentXtreamId: 42,
            contentType: 'vod',
            positionSeconds: 12,
            durationSeconds: 100,
        });
        expect(onSaved).toHaveBeenCalledTimes(1);
    });

    it('keeps the sound the relay read with the position (5-FILM-SON-RETENU)', () => {
        const { writer, save } = setup();

        writer.handleTimeUpdate({
            currentTime: 12.7,
            duration: 100.2,
            audioCodec: 'ac3',
        });

        expect(save).toHaveBeenCalledWith(
            'playlist-1',
            expect.objectContaining({ positionSeconds: 12, audioCodec: 'ac3' })
        );
    });

    it('throttles subsequent updates to one per 15s', () => {
        jest.useFakeTimers();
        const { writer, save } = setup();

        writer.handleTimeUpdate({ currentTime: 1, duration: 100 });
        expect(save).toHaveBeenCalledTimes(1);

        // The player fires ~4x/second; none of these may reach storage.
        jest.advanceTimersByTime(5000);
        writer.handleTimeUpdate({ currentTime: 6, duration: 100 });
        jest.advanceTimersByTime(5000);
        writer.handleTimeUpdate({ currentTime: 11, duration: 100 });
        expect(save).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(6000);
        writer.handleTimeUpdate({ currentTime: 17, duration: 100 });
        expect(save).toHaveBeenCalledTimes(2);
    });

    it('writes the second of a pause at once: Aurora may be killed during it', () => {
        jest.useFakeTimers();
        const { writer, save } = setup();
        const report = (currentTime: number, playing: boolean) =>
            writer.handleTimeUpdate({ currentTime, duration: 100, playing });

        report(1, true);
        jest.advanceTimersByTime(6000);
        report(7, true);
        expect(save).toHaveBeenCalledTimes(1);

        report(7.2, false);
        expect(save).toHaveBeenCalledTimes(2);
        expect(save).toHaveBeenLastCalledWith(
            'playlist-1',
            expect.objectContaining({ positionSeconds: 7 })
        );

        // Moved about in pause: once a second at most, like a held arrow key.
        jest.advanceTimersByTime(250);
        report(8, false);
        expect(save).toHaveBeenCalledTimes(2);
    });

    it('reset makes the next update write immediately', () => {
        jest.useFakeTimers();
        const { writer, save } = setup();

        writer.handleTimeUpdate({ currentTime: 1, duration: 100 });
        jest.advanceTimersByTime(1000);
        writer.handleTimeUpdate({ currentTime: 2, duration: 100 });
        expect(save).toHaveBeenCalledTimes(1);

        writer.reset();
        writer.handleTimeUpdate({ currentTime: 3, duration: 100 });
        expect(save).toHaveBeenCalledTimes(2);
    });

    it('writes nothing without a playback', () => {
        const { writer, save } = setup(null);

        writer.handleTimeUpdate({ currentTime: 5, duration: 100 });

        expect(save).not.toHaveBeenCalled();
    });

    it('writes nothing without contentInfo — there is no key to store under', () => {
        const { writer, save } = setup({
            streamUrl: 'http://example.com/movie.mkv',
            title: 'Dune',
        });

        writer.handleTimeUpdate({ currentTime: 5, duration: 100 });

        expect(save).not.toHaveBeenCalled();
    });

    it('floors fractional times', () => {
        const { writer, save } = setup();

        writer.handleTimeUpdate({ currentTime: 9.99, duration: 42.99 });

        expect(save.mock.calls[0][1]).toEqual(
            expect.objectContaining({
                positionSeconds: 9,
                durationSeconds: 42,
            })
        );
    });

    describe('resume latch', () => {
        function resuming(startTime: number): ResolvedPortalPlayback {
            return { ...playbackWithInfo(), startTime };
        }

        it('drops updates emitted before the engine reaches startTime', () => {
            // A resuming engine ticks at ~0 while it is still seeking. Writing
            // one of those overwrites the very position being resumed from.
            const { writer, save } = setup(resuming(2538));

            expect(
                writer.handleTimeUpdate({ currentTime: 12, duration: 7744 })
            ).toBe(false);
            expect(save).not.toHaveBeenCalled();
        });

        it('releases once, so a later seek backwards is still saved', () => {
            jest.useFakeTimers();
            const { writer, save } = setup(resuming(2538));

            writer.handleTimeUpdate({ currentTime: 12, duration: 7744 });
            // Reaching the resume point latches the guard open for good.
            writer.handleTimeUpdate({ currentTime: 2540, duration: 7744 });

            jest.advanceTimersByTime(16000);
            expect(
                writer.handleTimeUpdate({ currentTime: 30, duration: 7744 })
            ).toBe(true);
            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({ positionSeconds: 30 })
            );
        });

        it('gives up on a resume point the source cannot reach', () => {
            // Two hours carried into a 90-minute cut: the engine can never
            // report that time, so latching on it would suppress every save
            // for the whole session.
            const { writer, save } = setup(resuming(7200));

            expect(
                writer.handleTimeUpdate({ currentTime: 12, duration: 5400 })
            ).toBe(true);
            expect(save).toHaveBeenCalled();
        });

        // DEFAUT-VIDEO-DE-REFUS-PLACE-PERDUE-F6: a provider that refuses can
        // send a clip of a few seconds in the title's place.
        it.each([
            ['left at 40 min', { startTime: 2400 }],
            ['stated 43 min long', { knownDurationSeconds: 2601 }],
        ])('writes nothing of a refusal clip: a title %s', (_, known) => {
            const { writer, save } = setup({ ...playbackWithInfo(), ...known });

            expect(
                writer.handleTimeUpdate({ currentTime: 1, duration: 20 })
            ).toBe(false);
            expect(writer.playsRefusalClip()).toBe(true);
            writer.handleTimeUpdate({
                currentTime: 20,
                duration: 20,
                playing: false,
            });
            writer.flush();
            expect(save).not.toHaveBeenCalled();

            // The title itself, at last: written as ever.
            writer.reset();
            expect(writer.playsRefusalClip()).toBe(false);
            writer.handleTimeUpdate({ currentTime: 2402, duration: 2601 });
            expect(writer.playsRefusalClip()).toBe(false);
            expect(save).toHaveBeenCalledTimes(1);
        });

        it('keeps the place held back when a restart brings a refusal clip', () => {
            const { writer, save } = setup(resuming(2400));
            writer.handleTimeUpdate({ currentTime: 2400, duration: 2601 });
            writer.handleTimeUpdate({ currentTime: 2404, duration: 2601 });

            writer.handleTimeUpdate({ currentTime: 3, duration: 20 });
            writer.flush();

            expect(save).toHaveBeenCalledTimes(2);
            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({
                    positionSeconds: 2404,
                    durationSeconds: 2601,
                })
            );
        });

        it('writes a short title, or one whose length nobody knows', () => {
            const short = setup({
                ...playbackWithInfo(),
                knownDurationSeconds: 75,
            });
            short.writer.handleTimeUpdate({ currentTime: 5, duration: 50 });
            const unknown = setup();
            unknown.writer.handleTimeUpdate({ currentTime: 5, duration: 20 });

            expect(short.save).toHaveBeenCalledTimes(1);
            expect(unknown.save).toHaveBeenCalledTimes(1);
            expect(unknown.writer.playsRefusalClip()).toBe(false);
        });

        it('keeps the latch closed across an update with no contentInfo', () => {
            const { writer, playback } = setup(resuming(2538));

            writer.handleTimeUpdate({ currentTime: 12, duration: 7744 });
            playback.set({ streamUrl: 'http://example.com/x.mkv', title: 'X' });

            // Reporting `true` here would tell multi-source that a timecode of
            // ~0 can be carried to the next source.
            expect(
                writer.handleTimeUpdate({ currentTime: 13, duration: 7744 })
            ).toBe(false);
        });

        it('is cleared by reset, so a new resume waits again', () => {
            const { writer, playback } = setup();

            writer.handleTimeUpdate({ currentTime: 40, duration: 7744 });
            playback.set(resuming(2538));
            writer.reset();

            expect(
                writer.handleTimeUpdate({ currentTime: 12, duration: 7744 })
            ).toBe(false);
        });
    });

    // Hugo, 18 nov. 2026 : skipping to a time then closing the player at once
    // left Home on the old position — the throttle had not written it yet.
    it('tells the phone app each second it can believe, and forgets the film with its player', () => {
        const page = globalThis as { AuroraPhone?: unknown };
        const tell = jest.fn();
        page.AuroraPhone = { tell };
        const second = () => {
            const [order, film] = tell.mock.calls[tell.mock.calls.length - 1];
            expect(order).toBe('film');
            return film && JSON.parse(film).position.positionSeconds;
        };
        try {
            const { writer, save } = setup({
                ...playbackWithInfo(),
                startTime: 600,
            });
            // Still on its way to where the film was left.
            writer.handleTimeUpdate({ currentTime: 0, duration: 5400 });
            expect(tell).not.toHaveBeenCalled();
            writer.handleTimeUpdate({ currentTime: 600, duration: 5400 });
            expect(second()).toBe(600);
            // The throttle still holds it back from storage.
            writer.handleTimeUpdate({ currentTime: 604, duration: 5400 });
            expect(second()).toBe(604);
            expect(save).toHaveBeenCalledTimes(1);
            // Hidden, or closed: that very second.
            writer.handleTimeUpdate({ currentTime: 606, duration: 5400 });
            expect(second()).toBe(604);
            writer.flush();
            expect(second()).toBe(606);
            writer.reset();
            expect(second()).toBeNull();
        } finally {
            delete page.AuroraPhone;
        }
    });

    describe('flush', () => {
        it('writes the position a throttled update left unsaved', () => {
            jest.useFakeTimers();
            const { writer, save, onSaved } = setup();

            writer.handleTimeUpdate({ currentTime: 100, duration: 7744 });
            jest.advanceTimersByTime(1000);
            writer.handleTimeUpdate({ currentTime: 101, duration: 7744 });
            expect(save).toHaveBeenCalledTimes(1);

            writer.flush();

            expect(save).toHaveBeenCalledTimes(2);
            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({ positionSeconds: 101 })
            );
            expect(onSaved).toHaveBeenCalledTimes(2);
        });

        it('writes nothing when the last update was already saved, nor twice', () => {
            jest.useFakeTimers();
            const { writer, save } = setup();

            writer.handleTimeUpdate({ currentTime: 100, duration: 7744 });
            writer.flush();
            expect(save).toHaveBeenCalledTimes(1);

            jest.advanceTimersByTime(1000);
            writer.handleTimeUpdate({ currentTime: 101, duration: 7744 });
            writer.flush();
            writer.flush();
            expect(save).toHaveBeenCalledTimes(2);
        });

        it('keeps the key it was seen with once the player is cleared', () => {
            // Xtream clears the playback before resetting the writer.
            jest.useFakeTimers();
            const { writer, save, playback } = setup();

            writer.handleTimeUpdate({ currentTime: 100, duration: 7744 });
            jest.advanceTimersByTime(1000);
            writer.handleTimeUpdate({ currentTime: 101, duration: 7744 });
            playback.set(null);
            writer.flush();

            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({
                    contentXtreamId: 42,
                    positionSeconds: 101,
                })
            );
        });

        it('writes nothing while a resume is still on its way', () => {
            const { writer, save } = setup({
                ...playbackWithInfo(),
                startTime: 2538,
            });

            writer.handleTimeUpdate({ currentTime: 12, duration: 7744 });
            writer.flush();

            expect(save).not.toHaveBeenCalled();
        });

        it('has nothing left to write after reset', () => {
            jest.useFakeTimers();
            const { writer, save } = setup();

            writer.handleTimeUpdate({ currentTime: 100, duration: 7744 });
            jest.advanceTimersByTime(1000);
            writer.handleTimeUpdate({ currentTime: 101, duration: 7744 });
            writer.reset();
            writer.flush();

            expect(save).toHaveBeenCalledTimes(1);
        });
    });

    describe('seek', () => {
        it('writes a jump forward at once instead of waiting out the 15s', () => {
            jest.useFakeTimers();
            const { writer, save } = setup();

            writer.handleTimeUpdate({ currentTime: 100, duration: 7744 });
            jest.advanceTimersByTime(2000);
            writer.handleTimeUpdate({ currentTime: 102, duration: 7744 });
            expect(save).toHaveBeenCalledTimes(1);

            jest.advanceTimersByTime(250);
            writer.handleTimeUpdate({ currentTime: 4800, duration: 7744 });

            expect(save).toHaveBeenCalledTimes(2);
            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({ positionSeconds: 4800 })
            );
        });

        it('writes a jump backwards at once too', () => {
            jest.useFakeTimers();
            const { writer, save } = setup();

            writer.handleTimeUpdate({ currentTime: 4800, duration: 7744 });
            jest.advanceTimersByTime(2000);
            writer.handleTimeUpdate({ currentTime: 4802, duration: 7744 });
            jest.advanceTimersByTime(250);
            writer.handleTimeUpdate({ currentTime: 60, duration: 7744 });

            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({ positionSeconds: 60 })
            );
        });

        it('holds a burst of seeks to one write a second, the last kept for flush', () => {
            // Holding an arrow key must not hammer SQLite either.
            jest.useFakeTimers();
            const { writer, save } = setup();

            writer.handleTimeUpdate({ currentTime: 100, duration: 7744 });
            jest.advanceTimersByTime(1000);
            writer.handleTimeUpdate({ currentTime: 101, duration: 7744 });
            jest.advanceTimersByTime(250);
            writer.handleTimeUpdate({ currentTime: 900, duration: 7744 });
            expect(save).toHaveBeenCalledTimes(2);

            jest.advanceTimersByTime(250);
            writer.handleTimeUpdate({ currentTime: 1700, duration: 7744 });
            jest.advanceTimersByTime(250);
            writer.handleTimeUpdate({ currentTime: 2500, duration: 7744 });
            expect(save).toHaveBeenCalledTimes(2);

            writer.flush();
            expect(save).toHaveBeenCalledTimes(3);
            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({ positionSeconds: 2500 })
            );
        });

        it('does not take steady playback for a jump', () => {
            jest.useFakeTimers();
            const { writer, save } = setup();

            for (let t = 0; t < 40; t++) {
                writer.handleTimeUpdate({
                    currentTime: 100 + t * 0.25,
                    duration: 7744,
                });
                jest.advanceTimersByTime(250);
            }

            expect(save).toHaveBeenCalledTimes(1);
        });
    });

    // Hugo, 30 nov. 2026 : « au moment où je quitte la série ou le film, ça
    // doit bien enregistrer la dernière position ». Closing the window or
    // quitting the app tears the page down with the player still open, so no
    // caller flushes: up to 15s of the film were lost.
    describe('page exit', () => {
        /** Three updates inside one throttle window: only the first is written. */
        function playUntil12s(writer: InlinePlaybackPositionWriter) {
            writer.handleTimeUpdate({ currentTime: 10, duration: 5400.6 });
            jest.advanceTimersByTime(1000);
            writer.handleTimeUpdate({ currentTime: 11, duration: 5400.6 });
            jest.advanceTimersByTime(1700);
            writer.handleTimeUpdate({ currentTime: 12.7, duration: 5400.6 });
        }

        function exitHooks(spy: jest.SpyInstance) {
            return spy.mock.calls.filter(
                ([type]) => type === 'beforeunload' || type === 'pagehide'
            );
        }

        it('writes the held-back position once when the window closes', () => {
            jest.useFakeTimers();
            const { writer, save, onSaved } = setup();

            playUntil12s(writer);
            expect(save).toHaveBeenCalledTimes(1);

            // A closing window delivers both, in this order.
            exitPage('beforeunload');
            exitPage('pagehide');

            expect(save).toHaveBeenCalledTimes(2);
            expect(save).toHaveBeenLastCalledWith('playlist-1', {
                playlistId: 'playlist-1',
                contentXtreamId: 42,
                contentType: 'vod',
                positionSeconds: 12,
                durationSeconds: 5400,
            });
            expect(onSaved).toHaveBeenCalledTimes(2);
        });

        it('still writes on pagehide when beforeunload never came', () => {
            jest.useFakeTimers();
            const { writer, save } = setup();

            playUntil12s(writer);
            exitPage('pagehide');

            expect(save).toHaveBeenCalledTimes(2);
            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({ positionSeconds: 12 })
            );

            exitPage('beforeunload');
            expect(save).toHaveBeenCalledTimes(2);
        });

        it('writes nothing more at exit once the player was closed and flushed', () => {
            jest.useFakeTimers();
            const { writer, save } = setup();

            playUntil12s(writer);
            writer.flush();
            expect(save).toHaveBeenCalledTimes(2);

            exitPage('beforeunload');
            exitPage('pagehide');

            expect(save).toHaveBeenCalledTimes(2);
        });

        it('writes nothing at exit after reset', () => {
            jest.useFakeTimers();
            const { writer, save } = setup();

            playUntil12s(writer);
            writer.reset();

            exitPage('beforeunload');
            exitPage('pagehide');

            expect(save).toHaveBeenCalledTimes(1);
        });

        it('leaves no listener on window once the playback was left', () => {
            jest.useFakeTimers();
            const added = jest.spyOn(window, 'addEventListener');
            const removed = jest.spyOn(window, 'removeEventListener');
            const { writer, save } = setup();

            playUntil12s(writer);
            const hooks = exitHooks(added);
            expect(hooks.map(([type]) => type)).toEqual([
                'beforeunload',
                'pagehide',
            ]);

            // What the film and series pages do when the viewer leaves.
            writer.flush();
            writer.reset();

            for (const [type, listener] of hooks) {
                expect(removed).toHaveBeenCalledWith(type, listener);
            }
            exitPage('beforeunload');
            exitPage('pagehide');
            expect(save).toHaveBeenCalledTimes(2);
        });

        it('unhooks itself once the exit wrote, and hooks again for the next held-back update', () => {
            jest.useFakeTimers();
            const added = jest.spyOn(window, 'addEventListener');
            const removed = jest.spyOn(window, 'removeEventListener');
            const { writer, save } = setup();

            playUntil12s(writer);
            exitPage('beforeunload');
            expect(exitHooks(removed)).toHaveLength(2);

            // A beforeunload another handler cancelled: the page stays and
            // playback goes on, so the next held-back update must be covered.
            jest.advanceTimersByTime(1000);
            writer.handleTimeUpdate({ currentTime: 13.7, duration: 5400.6 });
            expect(exitHooks(added)).toHaveLength(4);

            exitPage('pagehide');
            expect(save).toHaveBeenCalledTimes(3);
            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({ positionSeconds: 13 })
            );
        });

        it('hooks once per held-back stretch, not on every update', () => {
            jest.useFakeTimers();
            const added = jest.spyOn(window, 'addEventListener');
            const { writer } = setup();

            for (let t = 0; t < 40; t++) {
                writer.handleTimeUpdate({
                    currentTime: 100 + t * 0.25,
                    duration: 7744,
                });
                jest.advanceTimersByTime(250);
            }

            expect(exitHooks(added).map(([type]) => type)).toEqual([
                'beforeunload',
                'pagehide',
            ]);
        });

        it('lets two live writers each write their own position', () => {
            jest.useFakeTimers();
            const film = setup();
            const episode = setup({
                ...playbackWithInfo(),
                streamUrl: 'http://example.com/s01e02.mkv',
                contentInfo: {
                    playlistId: 'playlist-2',
                    contentXtreamId: 7,
                    contentType: 'episode',
                },
            });

            film.writer.handleTimeUpdate({ currentTime: 10, duration: 5400 });
            episode.writer.handleTimeUpdate({
                currentTime: 300,
                duration: 2700,
            });
            jest.advanceTimersByTime(1000);
            film.writer.handleTimeUpdate({ currentTime: 11.4, duration: 5400 });
            episode.writer.handleTimeUpdate({
                currentTime: 301.9,
                duration: 2700,
            });

            exitPage('beforeunload');

            expect(film.save).toHaveBeenCalledTimes(2);
            expect(film.save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({
                    contentXtreamId: 42,
                    positionSeconds: 11,
                })
            );
            expect(episode.save).toHaveBeenCalledTimes(2);
            expect(episode.save).toHaveBeenLastCalledWith(
                'playlist-2',
                expect.objectContaining({
                    contentXtreamId: 7,
                    contentType: 'episode',
                    positionSeconds: 301,
                })
            );
        });

        it('writes nothing at exit while a resume is still on its way', () => {
            const { writer, save } = setup({
                ...playbackWithInfo(),
                startTime: 2538,
            });

            writer.handleTimeUpdate({ currentTime: 12, duration: 7744 });
            exitPage('beforeunload');
            exitPage('pagehide');

            expect(save).not.toHaveBeenCalled();
        });

        // 3R-TEL-REPRISE-APRES-AUTRE-APPLI-F4 — Hugo, 10 déc. 2026 à 03:03 et
        // 03:08: back from another app on his phone, the film was not where he
        // left it; 13:35, his choice B. Chrome can freeze, then discard, a
        // hidden tab with no beforeunload or pagehide: hidden is the last
        // event the page can count on.
        describe('the page hidden', () => {
            afterEach(() => {
                delete (document as { visibilityState?: unknown })
                    .visibilityState;
            });

            /** What switching to another app (or back) delivers to the page. */
            function showPage(state: 'hidden' | 'visible') {
                Object.defineProperty(document, 'visibilityState', {
                    configurable: true,
                    get: () => state,
                });
                document.dispatchEvent(
                    new Event('visibilitychange', { bubbles: true })
                );
            }

            function hiddenHooks(spy: jest.SpyInstance) {
                return spy.mock.calls.filter(
                    ([type]) => type === 'visibilitychange'
                );
            }

            it('writes the held-back position as soon as the page goes hidden', () => {
                jest.useFakeTimers();
                const { writer, save, onSaved } = setup();

                playUntil12s(writer);
                expect(save).toHaveBeenCalledTimes(1);

                showPage('hidden');

                expect(save).toHaveBeenCalledTimes(2);
                expect(save).toHaveBeenLastCalledWith('playlist-1', {
                    playlistId: 'playlist-1',
                    contentXtreamId: 42,
                    contentType: 'vod',
                    positionSeconds: 12,
                    durationSeconds: 5400,
                });
                expect(onSaved).toHaveBeenCalledTimes(2);

                // The tab closed from the app switcher afterwards: the
                // position is already written, nothing is written twice.
                exitPage('pagehide');
                expect(save).toHaveBeenCalledTimes(2);
            });

            it('writes nothing when the page comes back, and covers the next held-back update', () => {
                jest.useFakeTimers();
                const { writer, save } = setup();

                playUntil12s(writer);
                showPage('hidden');
                showPage('visible');
                expect(save).toHaveBeenCalledTimes(2);

                // Back in the app, playback goes on inside the same throttle
                // window; the next trip to another app writes that one.
                jest.advanceTimersByTime(1000);
                writer.handleTimeUpdate({
                    currentTime: 13.7,
                    duration: 5400.6,
                });
                expect(save).toHaveBeenCalledTimes(2);

                showPage('hidden');
                expect(save).toHaveBeenCalledTimes(3);
                expect(save).toHaveBeenLastCalledWith(
                    'playlist-1',
                    expect.objectContaining({ positionSeconds: 13 })
                );
            });

            it('writes nothing while the page stays visible', () => {
                jest.useFakeTimers();
                const { writer, save } = setup();

                playUntil12s(writer);
                showPage('visible');

                expect(save).toHaveBeenCalledTimes(1);
            });

            it('writes nothing hidden once the playback was left', () => {
                jest.useFakeTimers();
                const { writer, save } = setup();

                playUntil12s(writer);
                writer.reset();
                showPage('hidden');

                expect(save).toHaveBeenCalledTimes(1);
            });

            it('writes before a listener on document hears it, as the server session sends right then', () => {
                jest.useFakeTimers();
                const { writer, save } = setup();
                const heard: string[] = [];
                save.mockImplementation(() => heard.push('save'));
                // server-storage-session.ts listens like this, and sends its
                // queue with keepalive as soon as the page is hidden.
                const session = () => heard.push('session');
                document.addEventListener('visibilitychange', session);
                try {
                    playUntil12s(writer);
                    heard.length = 0;

                    showPage('hidden');
                } finally {
                    document.removeEventListener('visibilitychange', session);
                }

                expect(heard).toEqual(['save', 'session']);
            });

            it('listens on window in the capture phase, and lets go once it wrote', () => {
                jest.useFakeTimers();
                const added = jest.spyOn(window, 'addEventListener');
                const removed = jest.spyOn(window, 'removeEventListener');
                const { writer } = setup();

                playUntil12s(writer);
                const hooks = hiddenHooks(added);
                expect(hooks).toEqual([
                    [
                        'visibilitychange',
                        expect.any(Function),
                        { capture: true },
                    ],
                ]);
                expect(hiddenHooks(removed)).toEqual([]);

                showPage('hidden');

                expect(hiddenHooks(removed)).toEqual([
                    ['visibilitychange', hooks[0][1], { capture: true }],
                ]);
            });

            it('lets two live writers each write their own position', () => {
                jest.useFakeTimers();
                const film = setup();
                const episode = setup({
                    ...playbackWithInfo(),
                    streamUrl: 'http://example.com/s01e02.mkv',
                    contentInfo: {
                        playlistId: 'playlist-2',
                        contentXtreamId: 7,
                        contentType: 'episode',
                    },
                });

                film.writer.handleTimeUpdate({
                    currentTime: 10,
                    duration: 5400,
                });
                episode.writer.handleTimeUpdate({
                    currentTime: 300,
                    duration: 2700,
                });
                jest.advanceTimersByTime(1000);
                film.writer.handleTimeUpdate({
                    currentTime: 11.4,
                    duration: 5400,
                });
                episode.writer.handleTimeUpdate({
                    currentTime: 301.9,
                    duration: 2700,
                });

                showPage('hidden');

                expect(film.save).toHaveBeenLastCalledWith(
                    'playlist-1',
                    expect.objectContaining({ positionSeconds: 11 })
                );
                expect(episode.save).toHaveBeenLastCalledWith(
                    'playlist-2',
                    expect.objectContaining({ positionSeconds: 301 })
                );
            });
        });
    });
});
