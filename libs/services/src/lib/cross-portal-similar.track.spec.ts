import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { TmdbRecommendation } from '@iptvnator/shared/interfaces';
import { announceContentLanguageChange } from './content-language-changes';
import {
    type CrossPortalSimilarItem,
    type CrossPortalSimilarService,
    trackCrossPortalSimilar,
} from './cross-portal-similar.service';

const rec = (title: string): TmdbRecommendation =>
    ({ tmdbId: 1, title, year: 1999, posterUrl: null }) as TmdbRecommendation;

const item = (title: string): CrossPortalSimilarItem => ({
    title,
    posterUrl: null,
    year: 1999,
    match: {
        queryTitle: title,
        playlistId: 'pl-2',
        playlistName: 'Other Portal',
        categoryId: 9,
        xtreamId: 7,
        type: 'movie',
        trailingYear: null,
    },
});

describe('trackCrossPortalSimilar', () => {
    let matchRecommendations: jest.Mock;
    let answers: Array<(items: CrossPortalSimilarItem[]) => void>;
    let available: boolean;

    function track(recommendations: ReturnType<typeof signal<TmdbRecommendation[] | null>>) {
        const service = {
            get isAvailable() {
                return available;
            },
            matchRecommendations,
        } as unknown as CrossPortalSimilarService;
        const matched = TestBed.runInInjectionContext(() =>
            trackCrossPortalSimilar(service, () => ({
                recommendations: recommendations(),
                type: 'movie',
                excludePlaylistId: 'pl-1',
            }))
        );
        TestBed.tick();
        return matched;
    }

    const settle = async () => {
        await Promise.resolve();
        await Promise.resolve();
        TestBed.tick();
    };

    beforeEach(() => {
        available = true;
        answers = [];
        matchRecommendations = jest.fn(
            () =>
                new Promise<CrossPortalSimilarItem[]>((resolve) =>
                    answers.push(resolve)
                )
        );
    });

    it('loads the title on screen, without the current playlist', async () => {
        const matched = track(signal([rec('Heat')]));
        answers[0]([item('Heat')]);
        await settle();

        expect(matchRecommendations).toHaveBeenCalledWith(
            [rec('Heat')],
            'movie',
            { excludePlaylistId: 'pl-1' }
        );
        expect(matched().map((entry) => entry.title)).toEqual(['Heat']);
    });

    it('clears the cards of the title left at once, and drops its slow answer', async () => {
        const recommendations = signal<TmdbRecommendation[] | null>([rec('Heat')]);
        const matched = track(recommendations);
        answers[0]([item('Heat')]);
        await settle();

        recommendations.set([rec('Ronin')]);
        TestBed.tick();
        expect(matched()).toEqual([]);

        recommendations.set([rec('Collateral')]);
        TestBed.tick();
        answers[2]([item('Collateral')]);
        answers[1]([item('Ronin')]);
        await settle();

        expect(matched().map((entry) => entry.title)).toEqual(['Collateral']);
    });

    // Hugo, 17 Nov 2026 at 20:30: « se met a jour direct » ; « partout ».
    it('reads the title again when "French content only" changes, the cards kept until then', async () => {
        const matched = track(signal([rec('Heat')]));
        answers[0]([item('Heat')]);
        await settle();

        announceContentLanguageChange();
        TestBed.tick();
        expect(matchRecommendations).toHaveBeenCalledTimes(2);
        expect(matched().map((entry) => entry.title)).toEqual(['Heat']);

        answers[1]([]);
        await settle();
        expect(matched()).toEqual([]);
    });

    it('never lets an answer read under the old value land after the new one', async () => {
        const matched = track(signal([rec('Heat')]));
        announceContentLanguageChange();
        TestBed.tick();

        answers[1]([]);
        answers[0]([item('Heat')]);
        await settle();

        expect(matched()).toEqual([]);
    });

    it('asks nothing without recommendations, nor in the PWA', async () => {
        const recommendations = signal<TmdbRecommendation[] | null>(null);
        const matched = track(recommendations);
        expect(matchRecommendations).not.toHaveBeenCalled();

        available = false;
        recommendations.set([rec('Heat')]);
        TestBed.tick();
        await settle();

        expect(matchRecommendations).not.toHaveBeenCalled();
        expect(matched()).toEqual([]);
    });
});
