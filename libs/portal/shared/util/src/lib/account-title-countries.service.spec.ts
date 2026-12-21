import {
    AccountTitleCountriesService,
    titleCountriesListing,
} from './account-title-countries.service';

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

    // 3R-DEMARRAGE-PAYS-APRES-ACCUEIL-F1 (Hugo, 21 Dec 2026 at 15:14: « fait
    // la meilleur solution sans erreur ou de bug »): the home page holds the
    // worker's read until its own rows are in, since the database runs one
    // query at a time. Holding it never hides keys already read: the home
    // page's rows go back to not ready on every reload of the accounts.
    it('asks nothing while held, giving what is already read, and asks once let go', async () => {
        const countries = new AccountTitleCountriesService();

        // Never read: the closing countries leave, nothing asked.
        expect(countries.apart('p1', 'a', 'movie', false)?.size).toBe(0);
        expect(answers).toHaveLength(0);

        // Let go: asked once, however often the cards read it.
        expect(countries.apart('p1', 'a', 'movie')?.size).toBe(0);
        expect(countries.apart('p1', 'a', 'series', true)?.size).toBe(0);
        expect(answers.map((answer) => answer.account)).toEqual(['p1']);
        answers[0].resolve({ movie: ['FR|love island'], series: [] });
        await flush();

        // Refreshed while held: the last keys stay, nothing asked.
        expect([...(countries.apart('p1', 'b', 'movie', false) ?? [])]).toEqual(
            ['FR|love island']
        );
        expect(answers).toHaveLength(1);

        // Let go again: read again, once.
        countries.apart('p1', 'b', 'movie');
        countries.apart('p1', 'b', 'movie');
        expect(answers).toHaveLength(2);
    });

    it('keeps every name as written while held where there is no index to read', () => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: {},
        });
        expect(
            new AccountTitleCountriesService().apart('p1', 'a', 'movie', false)
        ).toBeNull();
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
