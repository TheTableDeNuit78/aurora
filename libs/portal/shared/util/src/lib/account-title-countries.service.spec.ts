import { signal } from '@angular/core';
import {
    AccountTitleCountriesService,
    titleCountriesListing,
} from './account-title-countries.service';

import { noteKeptTitlesChanged, setKeptTitles } from './kept-titles';

type Keys = { movie: string[]; series: string[] };

// D798 (21 Nov 2026): a screen without the account's lists (the home page)
// reads, from the database worker, which of its titles a closing country
// tells apart.
describe('AccountTitleCountriesService', () => {
    const bridge = window.electron as unknown as Record<string, unknown>;
    let answers: Array<{ account: string; resolve: (keys: Keys) => void }>;

    beforeEach(() => {
        answers = [];
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: {
                dbTitlesToldApartByCountry: jest.fn(
                    (account: string) =>
                        new Promise<Keys>((resolve) =>
                            answers.push({ account, resolve })
                        )
                ),
            },
        });
    });

    afterEach(() => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: bridge,
        });
    });

    const flush = () => new Promise((resolve) => setTimeout(resolve));

    it('keeps every name as written where there is no index to read', () => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: {},
        });
        expect(
            new AccountTitleCountriesService().apart('p1', 'a', 'series')
        ).toBeNull();
    });

    it('tells nothing apart until the account is read, then its keys, asked once', async () => {
        const countries = new AccountTitleCountriesService();

        // The old app: « Tant que la liste n'est pas lue, le pays part ».
        expect(countries.apart('p1', 'a', 'series')?.size).toBe(0);
        expect(countries.apart('p1', 'a', 'movie')?.size).toBe(0);
        expect(answers.map((answer) => answer.account)).toEqual(['p1']);

        answers[0].resolve({ movie: ['FR|love island'], series: [] });
        await flush();
        expect([...(countries.apart('p1', 'a', 'movie') ?? [])]).toEqual([
            'FR|love island',
        ]);
        expect(countries.apart('p1', 'a', 'series')?.size).toBe(0);
        expect(answers).toHaveLength(1);
    });

    it('reads again when the account is refreshed, keeping the last keys meanwhile', async () => {
        const countries = new AccountTitleCountriesService();
        countries.apart('p1', 'a', 'movie');
        answers[0].resolve({ movie: ['FR|love island'], series: [] });
        await flush();

        expect([...(countries.apart('p1', 'b', 'movie') ?? [])]).toEqual([
            'FR|love island',
        ]);
        expect(answers).toHaveLength(2);

        answers[1].resolve({ movie: [], series: ['FR|shameless'] });
        await flush();
        expect(countries.apart('p1', 'b', 'movie')?.size).toBe(0);
        expect([...(countries.apart('p1', 'b', 'series') ?? [])]).toEqual([
            'FR|shameless',
        ]);
    });

    it('never lets an older answer replace a newer one', async () => {
        const countries = new AccountTitleCountriesService();
        countries.apart('p1', 'a', 'movie');
        countries.apart('p1', 'b', 'movie');
        expect(answers).toHaveLength(2);

        answers[1].resolve({ movie: ['FR|new'], series: [] });
        await flush();
        answers[0].resolve({ movie: ['FR|old'], series: [] });
        await flush();
        expect([...(countries.apart('p1', 'b', 'movie') ?? [])]).toEqual([
            'FR|new',
        ]);
        expect(answers).toHaveLength(2);
    });

    // 4.35: the phone's Home, « YAGA (2026) (CA) » under its poster.
    it('on a phone, reads the lists it keeps: again under another box, once they change, and while none is kept', async () => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: undefined,
        });
        const box = signal('true');
        let keeps = false;
        let kept: Keys | null = null;
        const read = jest.fn(async (_account: string) => kept);
        setKeptTitles({
            available: () => keeps,
            shownUnder: () => box(),
            countries: read,
            categories: async () => null,
        });
        try {
            const countries = new AccountTitleCountriesService();
            const films = () => {
                const keys = countries.apart('p1', 'a', 'movie');
                return keys && [...keys];
            };
            // A page that keeps no list: every name as written.
            expect(films()).toBeNull();
            expect(read).not.toHaveBeenCalled();

            // Nothing kept yet: asked again by the next screen.
            keeps = true;
            expect(films()).toEqual([]);
            await flush();
            kept = { movie: ['FR|love island'], series: [] };
            expect(films()).toEqual([]);
            await flush();
            expect(films()).toEqual(['FR|love island']);
            expect(read.mock.calls).toEqual([['p1'], ['p1']]);

            kept = { movie: ['FR|shameless'], series: [] };
            box.set('false');
            expect(films()).toEqual(['FR|love island']);
            await flush();
            expect(films()).toEqual(['FR|shameless']);
            expect(read).toHaveBeenCalledTimes(3);

            kept = { movie: [], series: [] };
            noteKeptTitlesChanged();
            expect(films()).toEqual(['FR|shameless']);
            await flush();
            expect(films()).toEqual([]);
            expect(read).toHaveBeenCalledTimes(4);
        } finally {
            setKeptTitles(null);
        }
    });

    it('reads each account on its own', async () => {
        const countries = new AccountTitleCountriesService();
        countries.apart('p1', 'a', 'movie');
        countries.apart('p2', 'a', 'movie');
        expect(answers.map((answer) => answer.account)).toEqual(['p1', 'p2']);

        answers[1].resolve({ movie: ['FR|p2 only'], series: [] });
        await flush();
        expect(countries.apart('p1', 'a', 'movie')?.size).toBe(0);
        expect([...(countries.apart('p2', 'a', 'movie') ?? [])]).toEqual([
            'FR|p2 only',
        ]);
    });
});

// One listing for every screen, so a sheet opened from the home page reuses
// the keys its card read, and asks the worker nothing more.
describe('titleCountriesListing', () => {
    it("names an account's last refresh, else its import, and the language revision", () => {
        expect(titleCountriesListing({ importDate: 1, updateDate: 2 }, 3)).toBe(
            titleCountriesListing({ updateDate: 2 }, 3)
        );
        expect(titleCountriesListing({ importDate: 1 }, 3)).not.toBe(
            titleCountriesListing({ importDate: 1, updateDate: 2 }, 3)
        );
        expect(titleCountriesListing({ importDate: 1 }, 3)).not.toBe(
            titleCountriesListing({ importDate: 1 }, 4)
        );
        expect(titleCountriesListing({}, 0)).not.toBe(
            titleCountriesListing({}, 1)
        );
    });
});
