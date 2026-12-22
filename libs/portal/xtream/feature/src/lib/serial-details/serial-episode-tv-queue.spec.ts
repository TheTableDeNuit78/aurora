import {
    AURORA_TV_MAX_QUEUE,
    type PlaybackPositionData,
    type XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';
import { buildSerialTvRun } from './serial-episode-tv-queue';

const buildSerialTvQueue = (...args: Parameters<typeof buildSerialTvRun>) => {
    const run = buildSerialTvRun(...args);
    return run.queue.slice(run.index);
};

const SERIES = 'NF - Lost in Space';

function episode(
    id: number,
    season: number,
    num: number,
    name?: string
): XtreamSerieEpisode {
    return {
        id: String(id),
        season,
        episode_num: num,
        title: `${SERIES} - S${String(season).padStart(2, '0')}E${String(num).padStart(2, '0')}${name ? ` - ${name}` : ''}`,
    } as XtreamSerieEpisode;
}

const s1e1 = episode(101, 1, 1, 'Impact');
const s1e2 = episode(102, 1, 2, 'Diamonds');
const s1e3 = episode(103, 1, 3);
const s2e1 = episode(201, 2, 1, 'Echoes');
const s10e1 = episode(1001, 10, 1, 'Far');

/** Seasons as the provider lists them: not in number order. */
const series = {
    series_id: 77,
    info: { name: SERIES, cover: 'http://provider.test/cover.jpg' },
    episodes: { '10': [s10e1], '2': [s2e1], '1': [s1e1, s1e2, s1e3] },
} as unknown as XtreamSerieDetailsView;

function position(
    id: number,
    positionSeconds: number,
    durationSeconds = 3000
): PlaybackPositionData {
    return {
        contentXtreamId: id,
        contentType: 'episode',
        seriesXtreamId: 77,
        positionSeconds,
        durationSeconds,
        updatedAt: '2026-12-01T00:00:00.000Z',
    } as PlaybackPositionData;
}

function build(
    from: XtreamSerieEpisode,
    positions: PlaybackPositionData[] = []
) {
    return buildSerialTvQueue({
        playlist: {
            id: 'pl-1',
            userAgent: 'UA',
            referrer: 'http://provider.test/',
            origin: 'http://provider.test',
        },
        selectedItem: series,
        episode: from,
        positions: new Map(positions.map((p) => [p.contentXtreamId, p])),
        streamUrlOf: (item) => `http://provider.test/series/u/p/${item.id}.mkv`,
    });
}

describe('buildSerialTvQueue (C228 d — « jenvoie un episode et ca enchaine »)', () => {
    it('runs from the episode sent to the end of the series, season after season in number order', () => {
        const queue = build(s1e2);
        expect(queue.map((item) => item.url)).toEqual([
            'http://provider.test/series/u/p/102.mkv',
            'http://provider.test/series/u/p/103.mkv',
            'http://provider.test/series/u/p/201.mkv',
            'http://provider.test/series/u/p/1001.mkv',
        ]);
    });

    it("each episode keeps its own saving place, so the TV writes its position and « vu » where the PC's do", () => {
        const queue = build(s1e3);
        expect(queue.map((item) => item.contentInfo)).toEqual([
            {
                playlistId: 'pl-1',
                contentXtreamId: 103,
                contentType: 'episode',
                seriesXtreamId: 77,
                seasonNumber: 1,
                episodeNumber: 3,
            },
            expect.objectContaining({ contentXtreamId: 201, seasonNumber: 2 }),
            expect.objectContaining({
                contentXtreamId: 1001,
                seasonNumber: 10,
            }),
        ]);
    });

    it('the episode sent resumes where it was left — even a few seconds in, as « Lire » does', () => {
        expect(build(s1e2, [position(102, 641)])[0].startSeconds).toBe(641);
        expect(build(s1e2, [position(102, 5)])[0].startSeconds).toBe(5);
    });

    it('a finished episode sent again starts from the beginning', () => {
        expect(build(s1e2, [position(102, 2950)])[0].startSeconds).toBe(0);
    });

    it('a next episode resumes only if it was started and not finished', () => {
        const queue = build(s1e1, [
            position(102, 2950), // vu
            position(103, 900), // commencé
            position(201, 5), // à peine ouvert
        ]);
        expect(queue.map((item) => item.startSeconds)).toEqual([
            0, 0, 900, 0, 0,
        ]);
    });

    it('the TV shows the series, then « S01E02 · name » — the bare code when the title only repeats it', () => {
        const queue = build(s1e2);
        expect(queue[0].title).toBe(SERIES);
        expect(queue[0].subtitle).toBe('S01E02 · Diamonds');
        expect(queue[1].subtitle).toBe('S01E03');
        expect(queue[2].subtitle).toBe('S02E01 · Echoes');
        expect(queue[0].poster).toBe('http://provider.test/cover.jpg');
    });

    it("carries the account's headers to the relay, for every episode", () => {
        for (const item of build(s2e1)) {
            expect(item).toEqual(
                expect.objectContaining({
                    userAgent: 'UA',
                    referer: 'http://provider.test/',
                    origin: 'http://provider.test',
                })
            );
        }
    });

    it('knows the length of an episode already opened', () => {
        expect(build(s1e2, [position(102, 641, 2700)])[0].durationSeconds).toBe(
            2700
        );
        expect(build(s1e3)[0].durationSeconds).toBeNull();
    });

    it('sends nothing for an episode the series no longer lists', () => {
        expect(build(episode(999, 1, 9))).toEqual([]);
    });
});

describe('buildSerialTvRun (C272 a — « voir les saisons et choisir lequel je veux »)', () => {
    function run(
        from: XtreamSerieEpisode,
        positions: PlaybackPositionData[] = [],
        selectedItem: XtreamSerieDetailsView = series
    ) {
        return buildSerialTvRun({
            playlist: {
                id: 'pl-1',
                userAgent: 'UA',
                referrer: 'http://provider.test/',
                origin: 'http://provider.test',
            },
            selectedItem,
            episode: from,
            positions: new Map(positions.map((p) => [p.contentXtreamId, p])),
            streamUrlOf: (item) =>
                `http://provider.test/series/u/p/${item.id}.mkv`,
        });
    }

    it('sends the whole series in order, `index` on the episode sent', () => {
        const { queue, index } = run(s1e3);
        expect(queue.map((item) => item.contentInfo?.contentXtreamId)).toEqual([
            101, 102, 103, 201, 1001,
        ]);
        expect(index).toBe(2);
    });

    it('marks each episode seen or not, as the series page does', () => {
        const { queue } = run(s1e2, [
            position(101, 2950), // vu
            position(102, 600), // commencé
        ]);
        expect(queue.map((item) => item.seen)).toEqual([
            true,
            false,
            false,
            false,
            false,
        ]);
        // An earlier episode in progress resumes where it was left.
        expect(run(s2e1, [position(102, 600)]).queue[1].startSeconds).toBe(600);
    });

    it("a series longer than the phone's limit sends the part holding the episode, from its season's start", () => {
        const long: XtreamSerieEpisode[] = [];
        for (let n = 1; n <= 80; n++) long.push(episode(3000 + n, 1, n));
        const s2: XtreamSerieEpisode[] = [];
        for (let n = 1; n <= 80; n++) s2.push(episode(4000 + n, 2, n));
        const big = {
            ...series,
            episodes: { '1': long, '2': s2 },
        } as unknown as XtreamSerieDetailsView;
        const sent = run(s2[9], [], big);
        expect(sent.queue).toHaveLength(80);
        expect(sent.queue[0].contentInfo?.contentXtreamId).toBe(4001);
        expect(sent.index).toBe(9);
        const first = run(long[4], [], big);
        expect(first.queue).toHaveLength(AURORA_TV_MAX_QUEUE);
        expect(first.index).toBe(4);
    });
});
