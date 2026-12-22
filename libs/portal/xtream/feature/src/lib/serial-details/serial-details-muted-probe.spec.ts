import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { StreamProbeService } from '@iptvnator/services';
import type { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import { XtreamMutedTitlesService } from '../xtream-muted-titles';
import { probeOpenedSeriesForMutedList } from './serial-details-muted-probe';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';

const episode = (id: string) => ({ id }) as XtreamSerieEpisode;

const series = (seriesId: number, name = 'Ghosts') =>
    ({
        series_id: seriesId,
        info: { name },
        seasons: [],
        episodes: {
            '1': [episode(`${seriesId}01`), episode(`${seriesId}02`)],
            '2': [episode(`${seriesId}11`)],
        },
    }) as unknown as XtreamSerieDetailsView;

function setup(available = true) {
    const selectedItem = signal<XtreamSerieDetailsView | null>(null);
    const shownSeason = signal<string | undefined>(undefined);
    const currentPlaylist = signal<{
        id: string;
        userAgent?: string;
        referrer?: string;
        origin?: string;
    } | null>({ id: 'a', userAgent: 'UA', referrer: 'http://r/' });
    const probeTitle = jest.fn().mockResolvedValue(true);
    const constructEpisodeStreamUrl = jest.fn(
        (item: XtreamSerieEpisode) => `http://x/series/${item.id}.mkv`
    );
    TestBed.configureTestingModule({
        providers: [
            {
                provide: XtreamStore,
                useValue: { currentPlaylist, constructEpisodeStreamUrl },
            },
            {
                provide: StreamProbeService,
                useValue: { isAvailable: available },
            },
            {
                provide: XtreamMutedTitlesService,
                useValue: { probeTitle },
            },
        ],
    });
    TestBed.runInInjectionContext(() =>
        probeOpenedSeriesForMutedList({ selectedItem, shownSeason })
    );
    return { selectedItem, shownSeason, probeTitle };
}

describe('the series page asks its provider once (C103 A)', () => {
    it('waits for the season shown, then asks for its first episode under the series id', () => {
        const { selectedItem, shownSeason, probeTitle } = setup();
        selectedItem.set(series(7));
        TestBed.tick();
        expect(probeTitle).not.toHaveBeenCalled();

        shownSeason.set('2');
        TestBed.tick();
        expect(probeTitle).toHaveBeenCalledWith(
            'series',
            'a',
            7,
            'http://x/series/711.mkv',
            { userAgent: 'UA', referer: 'http://r/', origin: undefined },
            // 3R-FICHE-SERIE-PREND-LA-PLACE: only when a place stays free for
            // the player on it (3R-SON-1ER-LANCEMENT-NOIR).
            {
                onlyWithRoom: {
                    id: 'a',
                    userAgent: 'UA',
                    referrer: 'http://r/',
                },
            }
        );
    });

    it('asks once per series shown, not on each season switch or enrichment', () => {
        const { selectedItem, shownSeason, probeTitle } = setup();
        selectedItem.set(series(7));
        shownSeason.set('1');
        TestBed.tick();
        shownSeason.set('2');
        selectedItem.set(series(7, 'Ghosts (TMDB)'));
        TestBed.tick();
        expect(probeTitle).toHaveBeenCalledTimes(1);
        expect(probeTitle.mock.calls[0][3]).toBe('http://x/series/701.mkv');

        selectedItem.set(series(8, 'Dark'));
        TestBed.tick();
        expect(probeTitle).toHaveBeenCalledTimes(2);
        expect(probeTitle.mock.calls[1][2]).toBe(8);
    });

    it('asks nothing for a season without episodes, nor in the web build', () => {
        const empty = setup();
        empty.selectedItem.set(series(7));
        empty.shownSeason.set('9');
        TestBed.tick();
        expect(empty.probeTitle).not.toHaveBeenCalled();

        TestBed.resetTestingModule();
        const web = setup(false);
        web.selectedItem.set(series(7));
        web.shownSeason.set('1');
        TestBed.tick();
        expect(web.probeTitle).not.toHaveBeenCalled();
    });
});
