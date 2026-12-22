import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { StreamProbeService } from '@iptvnator/services';
import type { XtreamVodDetails } from '@iptvnator/shared/interfaces';
import { XtreamMutedTitlesService } from '../xtream-muted-titles';
import { probeOpenedFilmForMutedList } from './vod-details-muted-probe';

function setup(available = true) {
    const playableVodItem = signal<XtreamVodDetails | null>(null);
    const selectedVodId = signal(42);
    const currentPlaylist = signal<{
        id: string;
        userAgent?: string;
        referrer?: string;
        origin?: string;
    } | null>({ id: 'a', userAgent: 'UA', referrer: 'http://r/' });
    const probeOpenedFilm = jest.fn().mockResolvedValue(undefined);
    const constructVodStreamUrl = jest
        .fn()
        .mockReturnValue('http://x/movie/42.mkv');
    TestBed.configureTestingModule({
        providers: [
            {
                provide: XtreamStore,
                useValue: { currentPlaylist, constructVodStreamUrl },
            },
            {
                provide: StreamProbeService,
                useValue: { isAvailable: available },
            },
            {
                provide: XtreamMutedTitlesService,
                useValue: { probeOpenedFilm },
            },
        ],
    });
    TestBed.runInInjectionContext(() =>
        probeOpenedFilmForMutedList({ playableVodItem, selectedVodId })
    );
    return { playableVodItem, selectedVodId, probeOpenedFilm };
}

const film = (name: string) => ({ info: { name } }) as XtreamVodDetails;

describe('the film page asks its provider once (C72 A)', () => {
    it('waits for a playable film, then asks with the playlist headers', () => {
        const { playableVodItem, probeOpenedFilm } = setup();
        TestBed.tick();
        expect(probeOpenedFilm).not.toHaveBeenCalled();

        playableVodItem.set(film('Dune'));
        TestBed.tick();
        expect(probeOpenedFilm).toHaveBeenCalledWith(
            'a',
            42,
            'http://x/movie/42.mkv',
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

    it('asks once per film shown, not on each later enrichment', () => {
        const { playableVodItem, selectedVodId, probeOpenedFilm } = setup();
        playableVodItem.set(film('Dune'));
        TestBed.tick();
        playableVodItem.set(film('Dune (TMDB)'));
        TestBed.tick();
        expect(probeOpenedFilm).toHaveBeenCalledTimes(1);

        selectedVodId.set(43);
        playableVodItem.set(film('Arrival'));
        TestBed.tick();
        expect(probeOpenedFilm).toHaveBeenCalledTimes(2);
        expect(probeOpenedFilm.mock.calls[1][1]).toBe(43);
    });

    it('asks nothing in the web build', () => {
        const { playableVodItem, probeOpenedFilm } = setup(false);
        playableVodItem.set(film('Dune'));
        TestBed.tick();
        expect(probeOpenedFilm).not.toHaveBeenCalled();
    });
});
