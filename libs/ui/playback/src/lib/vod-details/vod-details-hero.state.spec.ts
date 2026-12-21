import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    TranslateLoader,
    TranslateModule,
    TranslateService,
} from '@ngx-translate/core';
import { Observable, of, Subject } from 'rxjs';
import { injectTranslationTick } from '@iptvnator/services';
import type { NormalizedVodMeta } from '@iptvnator/shared/interfaces';
import { createVodDetailsHeroState } from './vod-details-hero.state';

const EN = {
    WORKSPACE: { DASHBOARD: { TYPE_MOVIE: 'Movie' } },
    XTREAM: { PLAY: 'Play' },
};

function createHero(
    loader: TranslateLoader,
    defaultLanguage?: string,
    meta = signal({} as NormalizedVodMeta)
) {
    TestBed.configureTestingModule({
        imports: [
            TranslateModule.forRoot({
                defaultLanguage,
                loader: { provide: TranslateLoader, useValue: loader },
            }),
        ],
    });
    const translate = TestBed.inject(TranslateService);
    const language = TestBed.runInInjectionContext(() =>
        injectTranslationTick()
    );
    const hero = createVodDetailsHeroState({
        meta,
        sourceLabel: signal('Portal'),
        playbackPosition: signal(null),
        playbackDurationSeconds: signal(null),
        hasPlaybackPosition: signal(false),
        isWatched: signal(false),
        playbackStartPending: signal(false),
        isOfflinePrimary: signal(false),
        similarInPortals: signal([]),
        translate,
        language,
    });
    return { translate, hero };
}

describe('createVodDetailsHeroState', () => {
    // #16, seen in the exe on 20 Nov 2026: TMDB's English names in the
    // French app.
    it('names the countries in the app language, and again after a switch', () => {
        const meta = signal({
            tmdbCountries: [{ code: 'US', name: 'United States of America' }],
        } as NormalizedVodMeta);
        const { translate, hero } = createHero(
            { getTranslation: () => of({}) },
            undefined,
            meta
        );
        const labels = () => hero.countryChips().map((chip) => chip.label);

        translate.use('fr');
        expect(labels()).toEqual(['États-Unis']);

        translate.use('en');
        expect(labels()).toEqual(['USA']);

        meta.set({ country: 'Italy, Fictionland' } as NormalizedVodMeta);
        translate.use('fr');
        expect(labels()).toEqual(['Italie', 'Fictionland']);
    });

    it('reads the title, the note and the length like the Xtream sheet', () => {
        const meta = signal({
            title: 'FR - The Ledger (2026)',
            year: '2026',
            duration: '01:52:00',
            ratingImdb: '7.455',
        } as NormalizedVodMeta);
        const { translate, hero } = createHero(
            { getTranslation: () => of({}) },
            undefined,
            meta
        );
        translate.setTranslation('fr', {
            PORTALS: {
                DETAIL: {
                    DURATION_CHIP_HOURS_MINUTES: '{{hours}} h {{minutes}}',
                },
            },
        });
        translate.use('fr');

        expect(hero.heading()).toMatchObject({
            title: 'The Ledger',
            language: 'FR',
        });
        expect(hero.ratingChip()).toBe('7.5');
        expect(hero.durationLabel()).toBe('1 h 52');
        // The duration is its chip: « Lire » alone.
        expect(hero.primaryAction().meta).toBeNull();

        // Another year in the name than the sheet's stays in the title.
        meta.set({
            title: 'The Ledger (1970)',
            year: '2026',
            ratingImdb: '0',
        } as NormalizedVodMeta);
        expect(hero.heading()).toMatchObject({
            title: 'The Ledger (1970)',
            language: null,
        });
        expect(hero.ratingChip()).toBeNull();
        expect(hero.durationLabel()).toBeNull();
    });

    it('re-words its labels after a runtime language switch', () => {
        const { translate, hero } = createHero({
            getTranslation: () => of({}),
        });
        translate.setTranslation('en', EN);
        translate.setTranslation('ru', {
            WORKSPACE: { DASHBOARD: { TYPE_MOVIE: 'Фильм' } },
            XTREAM: { PLAY: 'Смотреть' },
        });
        translate.use('en');

        expect(hero.kindLabel()).toBe('Movie · Portal');
        expect(hero.primaryAction().label).toBe('Play');

        translate.use('ru');

        expect(hero.kindLabel()).toBe('Фильм · Portal');
        expect(hero.primaryAction().label).toBe('Смотреть');
    });

    it('replaces raw keys once a start-up dictionary lands without use()', () => {
        // No saved language: the app never calls use(), so the default
        // language's dictionary arriving is the only event.
        const dictionary = new Subject<Record<string, unknown>>();
        const { hero } = createHero(
            {
                getTranslation: (): Observable<Record<string, unknown>> =>
                    dictionary,
            },
            'en'
        );

        expect(hero.kindLabel()).toBe(
            'WORKSPACE.DASHBOARD.TYPE_MOVIE · Portal'
        );
        expect(hero.primaryAction().label).toBe('XTREAM.PLAY');

        dictionary.next(EN);
        dictionary.complete();

        expect(hero.kindLabel()).toBe('Movie · Portal');
        expect(hero.primaryAction().label).toBe('Play');
    });

    it('keeps no MPV/VLC choice: the primary button is the HTML5 « Lire »', () => {
        // 3R-LECTEURS-HTML5-SEUL-F5: the hero used to pick MPV or VLC from
        // the player setting for the « … » menu's external row.
        const { hero } = createHero({
            getTranslation: () => of(EN),
        });

        expect('externalPlayer' in hero).toBe(false);
        expect(hero.primaryAction()).toMatchObject({
            icon: 'play_arrow',
            state: 'idle',
        });
    });
});
