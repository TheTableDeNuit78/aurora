import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    StalkerStore,
    type StalkerSelectedVodItem,
} from '@iptvnator/portal/stalker/data-access';
import { SettingsStore } from '@iptvnator/services';
import { TrailerDialogService } from '@iptvnator/ui/components';
import { StalkerSeriesHeroPresenter } from './stalker-series-hero.presenter';

describe('StalkerSeriesHeroPresenter', () => {
    // Point D of task 17 (Hugo, 17 Nov 2026 at 14:31: « Faudrait voir si
    // chaque option fait vraiment le truc demande »): Settings ▸ « Lire les
    // bandes-annonces en fond des détails » is the only thing that puts the
    // TMDB trailer behind a Stalker series hero; the Trailer button keeps it.
    it('plays the series trailer behind the hero only while its setting is on', () => {
        const backdrop = signal<boolean | undefined>(undefined);
        const dialog = { show: jest.fn(), prepare: jest.fn() };
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                StalkerSeriesHeroPresenter,
                {
                    provide: StalkerStore,
                    useValue: { currentPlaylist: signal({ title: 'Portal' }) },
                },
                {
                    provide: SettingsStore,
                    useValue: { detailTrailerBackdrop: backdrop },
                },
                {
                    provide: TrailerDialogService,
                    useValue: dialog,
                },
            ],
        });
        const presenter = TestBed.inject(StalkerSeriesHeroPresenter);
        const kaamelott = (tmdb_trailer: string) =>
            ({
                info: {
                    name: 'Kaamelott',
                    releasedate: '2005-01-03',
                    tmdb_trailer,
                },
            }) as unknown as StalkerSelectedVodItem;
        const displayItem = signal(kaamelott('dQw4w9WgXcQ'));
        presenter.bind({
            displayItem,
            quickStart: signal(null),
            yearLabel: () => '2005',
            episodesBySeason: signal({}),
            unloadedSeasonKeys: signal([]),
            similarInPortals: signal([]),
            openSimilarInPortals: jest.fn(),
        });
        const trailer = presenter.trailerEmbedUrl();
        expect(trailer).toContain('dQw4w9WgXcQ');

        // Off by default (unset), and off when unticked.
        expect(presenter.trailerBackdropUrl()).toBeNull();
        backdrop.set(false);
        expect(presenter.trailerBackdropUrl()).toBeNull();

        backdrop.set(true);
        expect(presenter.trailerBackdropUrl()).toBe(trailer);

        backdrop.set(false);
        expect(presenter.trailerBackdropUrl()).toBeNull();
        expect(presenter.trailerEmbedUrl()).toBe(trailer);

        // 5-BANDE-ANNONCE-DES-LE-SURVOL-F3 (24 Dec 2026): the trailer made
        // ready is the one the button opens. 3.57: the button works with a
        // trailer, and without one.
        presenter.prepareTrailer();
        presenter.openTrailer();
        const said = { title: 'Kaamelott', year: '2005' };
        const asked = [{ embedUrl: trailer, ...said }];
        expect(dialog.prepare.mock.calls).toEqual([asked]);
        displayItem.set(kaamelott(''));
        presenter.openTrailer();
        expect(dialog.show.mock.calls).toEqual([
            asked,
            [{ embedUrl: null, ...said }],
        ]);
    });
});
