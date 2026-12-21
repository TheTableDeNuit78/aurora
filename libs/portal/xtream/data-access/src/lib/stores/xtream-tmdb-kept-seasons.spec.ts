import { mergeEpisodesWithTmdb } from '@iptvnator/services';
import type { TmdbEnrichmentService } from '@iptvnator/services';
import { TmdbMatchService } from '@iptvnator/services/tmdb-match';
import type {
    XtreamDetailAnswerWrite,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import {
    enrichSerialSeasonWithTmdb,
    enrichSerialSelectionWithTmdb,
} from './xtream-tmdb-enrichment';
import { createXtreamTmdbMergeKeeper } from './xtream-tmdb-kept-merges';
import {
    keptTmdbSeason,
    withKeptTmdbSeasons,
    type KeptTmdbSeasons,
} from './xtream-tmdb-kept-seasons';

// C145 d (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
// ect »): a series opened again showed its episodes as skeletons, then the
// provider's names turning into TMDB's (seen at 22:29). Each season TMDB
// filled is kept with the series' merge and drawn whole at once.

type SelectionRecord = { readonly [key: string]: unknown };

afterEach(() => localStorage.clear());

/** A stream detail as a real panel sends it: never kept twice. */
const streamDetails = {
    video: { codec_name: 'h264-synthetic', width: 1920, height: 1080 },
    audio: { codec_name: 'aac-synthetic', channels: 2 },
    bitrate: 4200,
};

function episode(
    num: number,
    season: number,
    extra: Partial<XtreamSerieEpisode> = {}
): XtreamSerieEpisode {
    return {
        id: `${season}-${num}`,
        episode_num: num,
        season,
        title: `Episode ${num}`,
        container_extension: 'mkv',
        info: { duration_secs: 0, duration: '00:00:00', ...streamDetails },
        ...extra,
    } as unknown as XtreamSerieEpisode;
}

const seasonOne = [
    episode(1, 1),
    episode(2, 1, { title: 'The Long Night', info: [] as never }),
    episode(3, 1, {
        info: { duration_secs: 2520, releasedate: '2024-01-03' } as never,
    }),
    episode(4, 1),
];
const seasonTwo = [episode(1, 2), episode(2, 2)];

const tmdbSeason = (season: number) => ({
    overview: `Season ${season} overview`,
    poster_path: `/season-${season}.jpg`,
    episodes: [1, 2, 3].map((num) => ({
        episode_number: num,
        name: `Synthetic chapter ${season}.${num}`,
        overview: `What happens in ${season}.${num}`,
        still_path: `/still-${season}-${num}.jpg`,
        air_date: `2024-0${season}-0${num}`,
        runtime: 44,
        vote_average: 7.46,
    })),
});

const series = {
    series_id: '7',
    info: { name: 'Synthetic Series Alpha', plot: 'Provider plot' },
    episodes: { '1': seasonOne, '2': seasonTwo },
};

describe('a kept season (C145 d)', () => {
    const name = 'Synthetic Series Alpha';
    let merged: ReturnType<typeof mergeEpisodesWithTmdb>;
    beforeEach(() => {
        merged = mergeEpisodesWithTmdb(
            seasonOne,
            tmdbSeason(1).episodes as never,
            name
        );
    });
    let kept: ReturnType<typeof keptTmdbSeason>;
    beforeEach(() => {
        kept = keptTmdbSeason({
            tmdbId: 1399,
            name,
            seasonCount: 2,
            provider: seasonOne,
            merged,
            overview: 'Season 1 overview',
            poster: 'https://image.tmdb.org/t/p/w342/season-1.jpg',
        });
    });
    const sheet = { ...series, info: { name, tmdb_id: 1399 } };
    const keptSeasons = (): KeptTmdbSeasons => {
        if (!kept) throw new Error('season 1 was not kept');
        return { '1': kept };
    };

    it('is drawn exactly as merged, and merging it again changes nothing', () => {
        const drawn = withKeptTmdbSeasons(sheet, keptSeasons());

        expect(drawn.seasons).toEqual(['1']);
        const episodes = (
            drawn.item['episodes'] as Record<string, XtreamSerieEpisode[]>
        )['1'];
        expect(JSON.stringify(episodes)).toBe(JSON.stringify(merged));
        expect(episodes.map((e) => e.title)).toEqual([
            'Synthetic chapter 1.1',
            'The Long Night',
            'Synthetic chapter 1.3',
            'Episode 4',
        ]);
        expect(
            JSON.stringify(
                mergeEpisodesWithTmdb(
                    episodes,
                    tmdbSeason(1).episodes as never,
                    name
                )
            )
        ).toBe(JSON.stringify(merged));
        const item = drawn.item as Record<string, unknown>;
        expect(item['tmdb_season_overviews']).toEqual({
            '1': 'Season 1 overview',
        });
        expect(item['tmdb_season_posters']).toEqual({
            '1': 'https://image.tmdb.org/t/p/w342/season-1.jpg',
        });
        // Season 2 was never kept: as the provider sent it.
        expect((drawn.item['episodes'] as Record<string, unknown>)['2']).toBe(
            seasonTwo
        );
    });

    it('keeps only what TMDB changed, never the stream details', () => {
        const text = JSON.stringify(kept);
        expect(text).not.toContain('h264-synthetic');
        expect(text).not.toContain('container_extension');
        expect(kept?.changes[3]).toBeNull();
        expect(text.length).toBeLessThan(JSON.stringify(merged).length);
    });

    it('is left out once the provider changed the season, or for another show', () => {
        const added = {
            ...sheet,
            episodes: { '1': [...seasonOne, episode(5, 1)], '2': seasonTwo },
        };
        expect(withKeptTmdbSeasons(added, keptSeasons())).toEqual({
            item: added,
            seasons: [],
        });
        const otherShow = { ...sheet, info: { name, tmdb_id: 82856 } };
        expect(withKeptTmdbSeasons(otherShow, keptSeasons()).seasons).toEqual(
            []
        );
        const oneSeasonLess = { ...sheet, episodes: { '1': seasonOne } };
        expect(
            withKeptTmdbSeasons(oneSeasonLess, keptSeasons()).seasons
        ).toEqual([]);
    });
});

function seriesEnrichment(matches: TmdbMatchService) {
    return {
        isEnabled: jest.fn(() => true),
        language: jest.fn(() => 'fr-FR'),
        getMatches: async () => matches,
        enrichMovie: jest.fn().mockResolvedValue(null),
        enrichTv: jest.fn().mockResolvedValue({
            id: 1399,
            overview: 'TMDB tv overview',
        }),
        getSeason: jest.fn(async (_id: number, season: number) =>
            tmdbSeason(season)
        ),
    } as unknown as TmdbEnrichmentService;
}

function storeOf(initial: SelectionRecord) {
    let item = initial;
    return {
        selectedItem: jest.fn(() => item),
        setSelectedItem: jest.fn((next: SelectionRecord | null) => {
            if (next) item = next;
        }),
        currentPlaylist: () => ({ id: 'kept-source' }),
        resetTmdbSeasonMetadata: jest.fn(),
    };
}

/** One opening: drawn, then the show's TMDB pass and its seasons'. */
async function open(
    keeper: ReturnType<typeof createXtreamTmdbMergeKeeper>,
    enrichment: TmdbEnrichmentService,
    sent: SelectionRecord
) {
    const tmdb = keeper('series', 'kept-source', '7', series.info);
    const drawn = tmdb.drawSeries(sent);
    const store = storeOf(drawn.item);
    await enrichSerialSelectionWithTmdb(
        store,
        enrichment,
        '7',
        () => true,
        tmdb.memory
    );
    for (const seasonKey of ['1', '2'])
        await enrichSerialSeasonWithTmdb(
            store,
            enrichment,
            seasonKey,
            () => true,
            keeper.opened('kept-source', '7')
        );
    return { drawn, store, shown: store.selectedItem() };
}

describe('a series opened again (C145 d)', () => {
    it('is drawn with its episodes merged at once, in the session and after a restart, then nothing moves', async () => {
        const writes: XtreamDetailAnswerWrite[] = [];
        const enrichment = seriesEnrichment(new TmdbMatchService());
        const keeper = createXtreamTmdbMergeKeeper(enrichment, (entry) =>
            writes.push(entry)
        );

        const first = await open(keeper, enrichment, series);
        expect(first.drawn.seasons).toBeNull();
        const titles = (item: SelectionRecord, season: string) =>
            (item['episodes'] as Record<string, XtreamSerieEpisode[]>)[
                season
            ].map((e) => e.title);
        expect(titles(first.shown, '1')[0]).toBe('Synthetic chapter 1.1');

        // Opened again in the session: whole in the first frame.
        const writesBefore = writes.length;
        const again = await open(keeper, enrichment, series);
        expect(again.drawn.seasons).toEqual(['1', '2']);
        expect(JSON.stringify(again.drawn.item)).toBe(
            JSON.stringify(first.shown)
        );
        // Its passes run again, and change nothing: no draw, no disk write.
        expect(again.store.setSelectedItem).not.toHaveBeenCalled();
        expect(writes.length).toBe(writesBefore);

        // After a restart: the merge read back from disk.
        const merge = [...writes].reverse().find((w) => w.merge)?.merge;
        expect(merge).toBeDefined();
        const matches = new TmdbMatchService();
        const restarted = createXtreamTmdbMergeKeeper(
            seriesEnrichment(matches)
        );
        restarted.restore(
            'kept-source',
            [
                {
                    kind: 'series',
                    itemId: '7',
                    answer: '{}',
                    merge: merge ?? null,
                },
            ],
            matches
        );
        const afterRestart = restarted(
            'series',
            'kept-source',
            '7',
            series.info
        ).drawSeries(series);
        expect(afterRestart.seasons).toEqual(['1', '2']);
        expect(JSON.stringify(afterRestart.item)).toBe(
            JSON.stringify(first.shown)
        );
    });

    it('draws a season the provider changed since as sent, the others whole', async () => {
        const enrichment = seriesEnrichment(new TmdbMatchService());
        const keeper = createXtreamTmdbMergeKeeper(enrichment);
        await open(keeper, enrichment, series);

        const newer = {
            ...series,
            episodes: { '1': seasonOne, '2': [...seasonTwo, episode(3, 2)] },
        };
        const drawn = keeper(
            'series',
            'kept-source',
            '7',
            series.info
        ).drawSeries(newer);
        expect(drawn.seasons).toEqual(['1']);
        expect((drawn.item['episodes'] as Record<string, unknown>)['2']).toBe(
            newer.episodes['2']
        );
    });

    it('forgets the seasons of another TMDB show once the series is matched again', async () => {
        const enrichment = seriesEnrichment(new TmdbMatchService());
        const keeper = createXtreamTmdbMergeKeeper(enrichment);
        await open(keeper, enrichment, series);

        (enrichment.enrichTv as jest.Mock).mockResolvedValue({
            id: 82856,
            overview: 'Another show',
        });
        const rematched = keeper('series', 'kept-source', '7', series.info);
        const store = storeOf(series);
        await enrichSerialSelectionWithTmdb(
            store,
            enrichment,
            '7',
            () => true,
            rematched.memory
        );
        const drawn = keeper(
            'series',
            'kept-source',
            '7',
            series.info
        ).drawSeries(series);
        expect((drawn.item['info'] as { tmdb_id?: number }).tmdb_id).toBe(
            82856
        );
        expect(drawn.seasons).toEqual([]);
    });
});
