import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { TmdbAiringService } from '@iptvnator/services';
import { localDay, type TmdbAiring } from '@iptvnator/shared/tmdb';
import { TranslateModule, TranslateService } from '@ngx-translate/core';

import { nextEpisodeDay } from './next-episode-day';
import { NextEpisodeLineComponent } from './next-episode-line.component';

// Idea 9 (CHOISIES.md:41; Hugo, 22 Nov 2026 at 14:45): « Prochain épisode :
// S03E07, le jeudi 26 nov. (États-Unis) » under a series' title.
describe('nextEpisodeDay', () => {
    it('says today, tomorrow, the weekday within the week, then the day', () => {
        expect(nextEpisodeDay('2026-11-22', '2026-11-22', 'fr')).toEqual({
            kind: 'today',
        });
        expect(nextEpisodeDay('2026-11-23', '2026-11-22', 'fr')).toEqual({
            kind: 'tomorrow',
        });
        expect(nextEpisodeDay('2026-11-26', '2026-11-22', 'fr')).toEqual({
            kind: 'on',
            date: 'jeudi 26 nov.',
        });
        expect(nextEpisodeDay('2026-12-21', '2026-11-22', 'fr')).toEqual({
            kind: 'on',
            date: '21 déc.',
        });
        expect(nextEpisodeDay('2027-01-08', '2026-11-22', 'fr')).toEqual({
            kind: 'on',
            date: '8 janv. 2027',
        });
        expect(nextEpisodeDay('2026-11-26', '2026-11-22', 'en-US')).toEqual({
            kind: 'on',
            date: 'Thursday, Nov 26',
        });
    });
});

describe('NextEpisodeLineComponent', () => {
    const inDays = (days: number) => {
        const day = new Date();
        day.setDate(day.getDate() + days);
        return localDay(day);
    };
    const airing = (
        date: string,
        country: string | null = 'US'
    ): TmdbAiring => ({
        next: { season: 3, episode: 7, date },
        country,
    });

    const render = async (
        answer: TmdbAiring | null,
        inputs: Record<string, unknown>,
        known?: TmdbAiring | null
    ) => {
        const getAiring = jest.fn().mockResolvedValue(answer);
        const peek = jest.fn(() => known);
        await TestBed.configureTestingModule({
            imports: [NextEpisodeLineComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: TmdbAiringService,
                    useValue: { getAiring, peek },
                },
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            PORTALS: {
                DETAIL: {
                    NEXT_EPISODE: 'Prochain épisode : {{code}}, {{day}}',
                    NEXT_EPISODE_IN_COUNTRY:
                        'Prochain épisode : {{code}}, {{day}} ({{country}})',
                    NEXT_EPISODE_TODAY: "aujourd'hui",
                    NEXT_EPISODE_TOMORROW: 'demain',
                    NEXT_EPISODE_ON: 'le {{date}}',
                    NEXT_EPISODE_HINT:
                        'Le jour de sa sortie dans son pays d’origine, selon TMDB. Ton fournisseur l’ajoute ensuite.',
                },
            },
        });
        translate.use('fr');
        const fixture = TestBed.createComponent(NextEpisodeLineComponent);
        for (const [name, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(name, value);
        }
        fixture.detectChanges();
        const firstFrame =
            (
                fixture.nativeElement.querySelector(
                    '[data-test-id="series-next-episode"]'
                ) as HTMLElement | null
            )?.textContent?.trim() ?? null;
        await fixture.whenStable();
        fixture.detectChanges();
        const line = fixture.nativeElement.querySelector(
            '[data-test-id="series-next-episode"]'
        ) as HTMLElement | null;
        return { fixture, line, getAiring, firstFrame };
    };

    it('writes the next episode, its day and its country, with its hint', async () => {
        const { line, getAiring } = await render(airing(inDays(1)), {
            tmdbId: 1399,
            lastEpisode: { season: 3, episode: 6 },
        });
        expect(getAiring).toHaveBeenCalledWith(1399);
        expect(line?.textContent?.trim()).toBe(
            'Prochain épisode : S03E07, demain (États-Unis)'
        );
        expect(line?.getAttribute('title')).toBe(
            'Le jour de sa sortie dans son pays d’origine, selon TMDB. Ton fournisseur l’ajoute ensuite.'
        );
    });

    // C145 d2: the hovered card asked it ahead; the sheet opened after draws
    // the line in its first frame, from the session's memory, asking nothing.
    it('draws an answer the session holds already in its first frame, asking nothing', async () => {
        const { firstFrame, getAiring } = await render(
            null,
            { tmdbId: 1399, lastEpisode: { season: 3, episode: 6 } },
            airing(inDays(1))
        );
        expect(firstFrame).toBe(
            'Prochain épisode : S03E07, demain (États-Unis)'
        );
        expect(getAiring).not.toHaveBeenCalled();
    });

    it('leaves the country out when TMDB gives none', async () => {
        const { line } = await render(airing(inDays(0), null), {
            tmdbId: 1399,
        });
        expect(line?.textContent?.trim()).toBe(
            "Prochain épisode : S03E07, aujourd'hui"
        );
    });

    it('shows nothing while the episodes load, once the provider has it, or without an id', async () => {
        const loading = await render(airing(inDays(1)), {
            tmdbId: 1399,
            ready: false,
        });
        expect(loading.line).toBeNull();
        expect(
            loading.fixture.nativeElement.classList.contains(
                'next-episode-line--empty'
            )
        ).toBe(true);

        TestBed.resetTestingModule();
        const added = await render(airing(inDays(1)), {
            tmdbId: 1399,
            lastEpisode: { season: 3, episode: 7 },
        });
        expect(added.line).toBeNull();

        TestBed.resetTestingModule();
        const none = await render(airing(inDays(1)), { tmdbId: null });
        expect(none.line).toBeNull();
        expect(none.getAiring).not.toHaveBeenCalled();
    });
});

// 4.4, point 18 (Hugo, 24 Nov 2026 at 20:23: « commence par la série 1 »):
// the old sheet's hint, word for word, with its typographic apostrophes
// (« d’origine », « l’ajoute » — fiche-serie.md:120, ProchainEpisode.tsx:48).
describe('The next episode hint, in French', () => {
    it('reads as the old sheet', () => {
        // From the workspace root: the ESM runner has no `__dirname`.
        const strings = JSON.parse(
            readFileSync(
                resolve(process.cwd(), 'apps/web/src/assets/i18n/fr.json'),
                'utf8'
            )
        ) as { PORTALS: { DETAIL: Record<string, string> } };

        expect(strings.PORTALS.DETAIL['NEXT_EPISODE_HINT']).toBe(
            'Le jour de sa sortie dans son pays d’origine, selon TMDB. Ton fournisseur l’ajoute ensuite.'
        );
    });
});
