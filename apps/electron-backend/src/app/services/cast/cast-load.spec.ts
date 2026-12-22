import { buildLoad, CastHls, HLS_FALLBACK_MS } from './cast-load';
import type { MediaStatusEntry } from './cast-receiver';
import type { CastItem } from './cast-run';

const RELAY = 'http://192.168.1.20:5000/audio-relay/t?start=600';
const LIST = 'http://192.168.1.20:5000/audio-relay/t/index.m3u8';
const POSTER = 'http://provider.example/p/42.jpg';

const film: CastItem = {
    source: { url: 'http://provider.example/movie/u/p/42.mkv' },
    title: 'Stardust',
    startSeconds: 600,
    durationSeconds: 7600,
    poster: POSTER,
    contentInfo: {
        playlistId: 'pl-1',
        contentXtreamId: 42,
        contentType: 'vod',
    },
};

const episode: CastItem = {
    source: { url: 'http://provider.example/series/u/p/5.mkv' },
    title: 'Malfaisante',
    subtitle: 'S1 E5',
    durationSeconds: 1500,
    contentInfo: {
        playlistId: 'pl-1',
        contentXtreamId: 105,
        contentType: 'episode',
        seriesXtreamId: 9,
        seasonNumber: 1,
        episodeNumber: 5,
    },
};

describe('buildLoad (C275 b)', () => {
    it('without a list: the LOAD of before C275 b, LIVE from 0, field for field', () => {
        expect(
            buildLoad(film, {
                url: RELAY,
                hlsUrl: null,
                startSeconds: 600,
                durationSeconds: 7600,
            })
        ).toEqual({
            type: 'LOAD',
            autoplay: true,
            currentTime: 0,
            media: {
                contentId: RELAY,
                contentType: 'video/mp4',
                streamType: 'LIVE',
                metadata: {
                    metadataType: 1,
                    title: 'Stardust',
                    images: [{ url: POSTER }],
                },
            },
        });
    });

    it('an episode goes as GENERIC with its « S1 E5 » subtitle (Hugo, 1 Dec. 2026 at 13:51)', () => {
        const load = buildLoad(episode, {
            url: RELAY,
            hlsUrl: null,
            startSeconds: 0,
            durationSeconds: 1500,
        });
        expect((load['media'] as Record<string, unknown>)['metadata']).toEqual({
            metadataType: 0,
            title: 'Malfaisante',
            subtitle: 'S1 E5',
        });
    });

    it('with a list: BUFFERED fMP4 HLS, the whole film, from the resume point, with its length', () => {
        expect(
            buildLoad(film, {
                url: RELAY,
                hlsUrl: LIST,
                startSeconds: 600,
                durationSeconds: 7600,
            })
        ).toEqual({
            type: 'LOAD',
            autoplay: true,
            currentTime: 600,
            media: {
                contentId: LIST,
                contentType: 'application/x-mpegURL',
                streamType: 'BUFFERED',
                hlsSegmentFormat: 'fmp4',
                hlsVideoSegmentFormat: 'fmp4',
                duration: 7600,
                metadata: {
                    metadataType: 1,
                    title: 'Stardust',
                    images: [{ url: POSTER }],
                },
            },
        });
    });

    it('a list whose length is not known leaves it to the TV, which reads it in the list', () => {
        const load = buildLoad(episode, {
            url: RELAY,
            hlsUrl: LIST,
            startSeconds: 0,
            durationSeconds: null,
        });
        const media = load['media'] as Record<string, unknown>;
        expect('duration' in media).toBe(false);
        expect(media['contentId']).toBe(LIST);
        expect(load['currentTime']).toBe(0);
    });
});

describe('CastHls (C275 b): HLS, and the way back to the stream of today', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    const playing: MediaStatusEntry = { playerState: 'PLAYING' };
    const failedWith = (idleReason: string): MediaStatusEntry => ({
        playerState: 'IDLE',
        idleReason,
    });

    it('no list: the stream of today, and no wait armed', () => {
        const fallBack = jest.fn();
        const hls = new CastHls(undefined, fallBack);
        expect(hls.begin(null)).toBeNull();
        expect(hls.begin(undefined)).toBeNull();
        expect(hls.begin('')).toBeNull();
        jest.advanceTimersByTime(10 * HLS_FALLBACK_MS);
        expect(fallBack).not.toHaveBeenCalled();
        expect(hls.canSeek).toBe(false);
    });

    it('a list the TV does not play in 15 s: the stream of today goes, once, for the rest of the session', () => {
        expect(HLS_FALLBACK_MS).toBe(15_000);
        const fallBack = jest.fn();
        const hls = new CastHls(undefined, fallBack);
        expect(hls.begin(LIST)).toBe(LIST);
        jest.advanceTimersByTime(HLS_FALLBACK_MS - 1);
        expect(fallBack).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(fallBack).toHaveBeenCalledTimes(1);
        // Refused once: the next films of the session go as the stream of today.
        expect(hls.begin(LIST)).toBeNull();
        jest.advanceTimersByTime(10 * HLS_FALLBACK_MS);
        expect(fallBack).toHaveBeenCalledTimes(1);
        expect(hls.refuse()).toBe(false);
        expect(fallBack).toHaveBeenCalledTimes(1);
    });

    it('the wait the session gives is the one kept', () => {
        const fallBack = jest.fn();
        const hls = new CastHls(500, fallBack);
        hls.begin(LIST);
        jest.advanceTimersByTime(499);
        expect(fallBack).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(fallBack).toHaveBeenCalledTimes(1);
    });

    it('a film that loads again (a jump before it played) starts its wait over', () => {
        const fallBack = jest.fn();
        const hls = new CastHls(undefined, fallBack);
        hls.begin(LIST);
        jest.advanceTimersByTime(10_000);
        expect(hls.begin(LIST)).toBe(LIST);
        // 20 s after the first LOAD, 10 s after the second: still waiting.
        jest.advanceTimersByTime(10_000);
        expect(fallBack).not.toHaveBeenCalled();
        jest.advanceTimersByTime(5_000);
        expect(fallBack).toHaveBeenCalledTimes(1);
    });

    it.each(['PLAYING', 'PAUSED'])(
        '%s proves the list plays: the wait ends, a jump is a SEEK, a later error is the film’s',
        (playerState) => {
            const fallBack = jest.fn();
            const hls = new CastHls(undefined, fallBack);
            hls.begin(LIST);
            expect(hls.canSeek).toBe(false);
            expect(hls.heard({ playerState })).toBe(false);
            expect(hls.canSeek).toBe(true);
            jest.advanceTimersByTime(10 * HLS_FALLBACK_MS);
            expect(hls.heard(failedWith('ERROR'))).toBe(false);
            expect(hls.refuse()).toBe(false);
            expect(fallBack).not.toHaveBeenCalled();
            // The next film is on trial again.
            expect(hls.begin(LIST)).toBe(LIST);
            expect(hls.canSeek).toBe(false);
        }
    );

    it.each(['ERROR', 'FINISHED'])(
        'IDLE / %s before it played: the list refused, the stream of today goes once',
        (idleReason) => {
            const fallBack = jest.fn();
            const hls = new CastHls(undefined, fallBack);
            hls.begin(LIST);
            expect(hls.heard(failedWith(idleReason))).toBe(true);
            expect(fallBack).toHaveBeenCalledTimes(1);
            expect(hls.heard(failedWith(idleReason))).toBe(false);
            jest.advanceTimersByTime(10 * HLS_FALLBACK_MS);
            expect(fallBack).toHaveBeenCalledTimes(1);
            expect(hls.canSeek).toBe(false);
        }
    );

    it('other statuses are no refusal: opening, buffering, a stop, a replaced film', () => {
        const fallBack = jest.fn();
        const hls = new CastHls(undefined, fallBack);
        hls.begin(LIST);
        const opening: MediaStatusEntry = {
            playerState: 'IDLE',
            extendedStatus: { playerState: 'LOADING' },
        };
        expect(hls.heard(opening)).toBe(false);
        expect(hls.heard({ playerState: 'BUFFERING' })).toBe(false);
        expect(hls.heard(failedWith('CANCELLED'))).toBe(false);
        expect(hls.heard(failedWith('INTERRUPTED'))).toBe(false);
        // An error reason on a film that is not IDLE is not an end.
        expect(
            hls.heard({ playerState: 'BUFFERING', idleReason: 'ERROR' })
        ).toBe(false);
        expect(fallBack).not.toHaveBeenCalled();
        // Buffering proves nothing: still on trial.
        expect(hls.canSeek).toBe(false);
    });

    it('the stream of today is never refused: its errors stay errors', () => {
        const fallBack = jest.fn();
        const hls = new CastHls(undefined, fallBack);
        hls.begin(null);
        expect(hls.heard(failedWith('ERROR'))).toBe(false);
        expect(hls.refuse()).toBe(false);
        expect(fallBack).not.toHaveBeenCalled();
    });

    it('halt (a stop, an end): the wait is cancelled, nothing loads after it', () => {
        const fallBack = jest.fn();
        const hls = new CastHls(undefined, fallBack);
        hls.begin(LIST);
        hls.halt();
        jest.advanceTimersByTime(10 * HLS_FALLBACK_MS);
        expect(hls.refuse()).toBe(false);
        expect(hls.heard(failedWith('ERROR'))).toBe(false);
        expect(fallBack).not.toHaveBeenCalled();
        expect(hls.canSeek).toBe(false);
    });

    describe('SEEK', () => {
        async function settle(): Promise<void> {
            for (let i = 0; i < 5; i++) await Promise.resolve();
        }

        it('sends one SEEK that plays on, and holds the clock until the TV answers the last one', async () => {
            const hls = new CastHls(undefined, () => undefined);
            hls.begin(LIST);
            hls.heard(playing);
            const sent: Array<Record<string, unknown>> = [];
            const answers: Array<() => void> = [];
            const send = (message: Record<string, unknown>) => {
                sent.push(message);
                return new Promise<unknown>((resolve) =>
                    answers.push(() => resolve(undefined))
                );
            };
            expect(hls.seeking).toBe(false);
            hls.seek(400, send);
            expect(sent).toEqual([
                {
                    type: 'SEEK',
                    currentTime: 400,
                    resumeState: 'PLAYBACK_START',
                },
            ]);
            expect(hls.seeking).toBe(true);
            hls.seek(430, send);
            expect(sent).toHaveLength(2);
            expect(sent[0]).not.toBe(sent[1]);
            answers[0]();
            await settle();
            // The first answer says where the first jump went: still held.
            expect(hls.seeking).toBe(true);
            answers[1]();
            await settle();
            expect(hls.seeking).toBe(false);
        });

        it('a SEEK the TV failed to answer lets the clock go too', async () => {
            const hls = new CastHls(undefined, () => undefined);
            hls.begin(LIST);
            hls.heard(playing);
            hls.seek(400, () =>
                Promise.reject(new Error('Cast SEEK timed out'))
            );
            expect(hls.seeking).toBe(true);
            await settle();
            expect(hls.seeking).toBe(false);
        });

        it('a new film lets the clock go', () => {
            const hls = new CastHls(undefined, () => undefined);
            hls.begin(LIST);
            hls.heard(playing);
            hls.seek(400, () => new Promise<unknown>(() => undefined));
            expect(hls.seeking).toBe(true);
            hls.begin(LIST);
            expect(hls.seeking).toBe(false);
        });
    });
});
