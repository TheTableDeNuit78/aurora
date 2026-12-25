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
        const dialog = { open: jest.fn(), prepare: jest.fn() };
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
        presenter.bind({
            displayItem: signal({
                info: { name: 'Kaamelott', tmdb_trailer: 'dQw4w9WgXcQ' },
            } as unknown as StalkerSelectedVodItem),
            quickStart: signal(null),
            yearLabel: () => null,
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
        // ready is the one the button opens.
        presenter.prepareTrailer();
        presenter.openTrailer();
        const asked = [[{ embedUrl: trailer, title: 'Kaamelott' }]];
        expect(dialog.prepare.mock.calls).toEqual(asked);
        expect(dialog.open.mock.calls).toEqual(asked);
    });
});
