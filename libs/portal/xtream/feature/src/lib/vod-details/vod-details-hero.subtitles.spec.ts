import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { SettingsStore } from '@iptvnator/services';
import { TrailerDialogService } from '@iptvnator/ui/components';
import { VodDetailsHeroPresenter } from './vod-details-hero.presenter';
import { provideSheetCountriesNotRead } from '../xtream-sheet-countries.testing';

// Idea 6 (CHOISIES.md:29; Hugo, 22 Nov 2026 at 14:45: « prend en compte que
// le reste dans ton tableau c'est a faire »): a film's sheet says which
// subtitles its provider lists — read as the old app read them
// (client.ts:1155-1170: `movie_data.subtitles`, else `info.subtitles`), each
// language named in the app's language, three on the chip, the whole list in
// its hint. Only what is listed: the player is not handed these files.

const FR = {
    PORTALS: {
        DETAIL: {
            SUBTITLES_CHIP: 'Sous-titres : {{languages}}',
            SUBTITLES_CHIP_MORE: 'Sous-titres : {{languages}} +{{count}}',
            SUBTITLES_CHIP_UNNAMED: 'Sous-titres',
            SUBTITLES_HINT: 'Sous-titres annoncés par ton fournisseur',
            SUBTITLES_HINT_LANGUAGES:
                'Sous-titres annoncés par ton fournisseur : {{languages}}',
        },
    },
};
const EN = {
    PORTALS: {
        DETAIL: {
            SUBTITLES_CHIP: 'Subtitles: {{languages}}',
            SUBTITLES_CHIP_MORE: 'Subtitles: {{languages}} +{{count}}',
            SUBTITLES_CHIP_UNNAMED: 'Subtitles',
            SUBTITLES_HINT: 'Subtitles your provider lists',
            SUBTITLES_HINT_LANGUAGES:
                'Subtitles your provider lists: {{languages}}',
        },
    },
};

function track(language: string | null): Record<string, string> {
    return {
        ...(language ? { language } : {}),
        url: `https://cdn.example/${language ?? 'track'}.srt`,
    };
}

function setUp(details: unknown | undefined) {
    TestBed.configureTestingModule({
        imports: [TranslateModule.forRoot()],
        providers: [
            VodDetailsHeroPresenter,
            provideSheetCountriesNotRead(),
            {
                provide: XtreamStore,
                useValue: { currentPlaylist: signal({ name: 'Portal' }) },
            },
            { provide: SettingsStore, useValue: {} },
            { provide: TrailerDialogService, useValue: { open: jest.fn() } },
        ],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('fr', FR);
    translate.setTranslation('en', EN);
    translate.use('fr');
    const presenter = TestBed.inject(VodDetailsHeroPresenter);
    const detailsSignal = signal<unknown>(details);
    presenter.bind({
        info: signal({ name: 'Black Harbor' } as never),
        position: signal(null),
        hasPlaybackPosition: signal(false),
        isOfflinePrimary: signal(false),
        formatPosition: () => '',
        similarItems: signal([]),
        similarInPortals: signal([]),
        openSimilar: jest.fn(),
        openSimilarInPortals: jest.fn(),
        ...(details === undefined ? {} : { details: detailsSignal }),
    });
    return { presenter, translate, details: detailsSignal };
}

describe('VodDetailsHeroPresenter — the subtitles the provider lists (idea 6)', () => {
    afterEach(() => TestBed.resetTestingModule());

    it('names them in the app language, and follows a language switch', () => {
        const { presenter, translate } = setUp({
            movie_data: { subtitles: [track('fr'), track('en')] },
        });

        expect(presenter.subtitlesChip()).toEqual({
            label: 'Sous-titres : français, anglais',
            tooltip:
                'Sous-titres annoncés par ton fournisseur : français, anglais',
        });

        translate.use('en');
        expect(presenter.subtitlesChip()).toEqual({
            label: 'Subtitles: French, English',
            tooltip: 'Subtitles your provider lists: French, English',
        });
    });

    it('shows three languages on the chip, then « +N », the whole list in its hint', () => {
        const { presenter } = setUp({
            movie_data: {
                subtitles: ['fr', 'en', 'es', 'de', 'it'].map(track),
            },
        });

        expect(presenter.subtitlesChip()).toEqual({
            label: 'Sous-titres : français, anglais, espagnol +2',
            tooltip:
                'Sous-titres annoncés par ton fournisseur : français, anglais, espagnol, allemand, italien',
        });
    });

    it('says « Sous-titres » alone when no listed track names its language', () => {
        const { presenter } = setUp({
            info: { subtitles: [track(null), track('sub')] },
        });

        expect(presenter.subtitlesChip()).toEqual({
            label: 'Sous-titres',
            tooltip: 'Sous-titres annoncés par ton fournisseur',
        });
    });

    it('shows nothing when the provider lists none, and follows the selected film', () => {
        const { presenter, details } = setUp({ movie_data: {} });
        expect(presenter.subtitlesChip()).toBeNull();

        details.set({ movie_data: { subtitles: [track('fr')] } });
        expect(presenter.subtitlesChip()?.label).toBe('Sous-titres : français');

        details.set(null);
        expect(presenter.subtitlesChip()).toBeNull();
    });

    it('shows nothing when the sheet binds no details', () => {
        const { presenter } = setUp(undefined);
        expect(presenter.subtitlesChip()).toBeNull();
        expect(presenter.subtitleDownloadCount()).toBe(0);
    });

    // 4-14 (F7 and idea 19, Hugo, 9 Dec 2026 at 20:17): the sheet's line
    // « N pistes de sous-titres seront téléchargées avec le film » counts what
    // the download sends — each address once, a track without one left out.
    it('counts the subtitles a download writes beside the film, following the selected film', () => {
        const { presenter, details } = setUp({
            movie_data: {
                subtitles: [
                    track('fr'),
                    track('en'),
                    track('fr'),
                    { language: 'de' },
                ],
            },
        });
        expect(presenter.subtitleDownloadCount()).toBe(2);

        details.set({ info: { subtitles: [track('it')] } });
        expect(presenter.subtitleDownloadCount()).toBe(1);

        details.set(null);
        expect(presenter.subtitleDownloadCount()).toBe(0);
    });
});
