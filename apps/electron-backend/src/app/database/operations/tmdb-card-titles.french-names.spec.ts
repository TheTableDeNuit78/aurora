import type { AppDatabase } from '../database.types';

// C144 a (Hugo, 25 Nov 2026 at 16:22: « C144A »): the searches find a title by
// its French name from the worker's memory, read once at its first request,
// again after a write or « Vider le cache TMDB » — never by a search itself,
// whose own queries stay as they were (one `all`, its phases unmoved).
type Titles = typeof import('./tmdb-card-titles.operations');

function load(): Titles {
    let titles!: Titles;
    jest.isolateModules(() => {
        titles = jest.requireActual('./tmdb-card-titles.operations');
    });
    return titles;
}

const ODYSSEY = [{ title: 'FR - The Odyssey (2026)', name: "L'Odyssée" }];

describe('the searches’ French names', () => {
    // The longest word passed over first (the bench of 19:46): the very
    // names, with the very scores, the full score finds.
    it('find what the full score finds, every word order and short word', async () => {
        const titles = load();
        const { normalizeSearchMatchText, scoreNormalizedSearchText } =
            jest.requireActual('./content-search.util');
        const names = [
            'La Traversée Synthétique',
            'Le Retour du Synthétique',
            'Retour vers le passé',
            'US: A&E en direct',
            'A&E',
            "L'Odyssée",
            'Les Anneaux de pouvoir',
            'Lala, la vie',
        ];
        const rows = names.map((name, i) => ({ title: `T${i}`, name }));
        const db = {
            all: jest.fn().mockResolvedValue(rows),
        } as unknown as AppDatabase;
        titles.readFrenchNamesOnce(db);
        for (const term of [
            'traversee synthetique',
            'synthetique traversee',
            'synth',
            'retour le',
            'le retour',
            'la',
            'a e',
            'ODYSSÉE',
            'anneaux pouvoir de',
            'zz',
        ]) {
            const searchText = normalizeSearchMatchText(term);
            const expected = new Map<string, number>();
            for (const row of rows) {
                const score = scoreNormalizedSearchText(
                    normalizeSearchMatchText(row.name),
                    searchText
                );
                if (score !== null) expected.set(row.title, score);
            }
            await expect(titles.providerTitlesNamedLike(term)).resolves.toEqual(
                expected
            );
        }
    });

    it('are read once, outside the searches, and found by any spelling', async () => {
        const titles = load();
        const all = jest.fn().mockResolvedValue(ODYSSEY);
        const db = { all } as unknown as AppDatabase;

        // Before the worker's first request: none, and no query of a search.
        await expect(
            titles.providerTitlesNamedLike('odyssee')
        ).resolves.toEqual(new Map());
        expect(all).not.toHaveBeenCalled();

        titles.readFrenchNamesOnce(db);
        titles.readFrenchNamesOnce(db);
        expect(all).toHaveBeenCalledTimes(1);
        const found = await titles.providerTitlesNamedLike('Odyssée');
        expect([...found.keys()]).toEqual(['FR - The Odyssey (2026)']);
        expect(await titles.providerTitlesNamedLike('ODYSSEE')).toEqual(found);
        await expect(titles.providerTitlesNamedLike('Dune')).resolves.toEqual(
            new Map()
        );
        expect(all).toHaveBeenCalledTimes(1);

        // « Vider le cache TMDB »: gone at once, then read again.
        titles.forgetFrenchNames();
        await expect(
            titles.providerTitlesNamedLike('odyssee')
        ).resolves.toEqual(new Map());
        all.mockResolvedValueOnce([]);
        await titles.readFrenchNamesAgain(db);
        await expect(
            titles.providerTitlesNamedLike('odyssee')
        ).resolves.toEqual(new Map());
        expect(all).toHaveBeenCalledTimes(2);
    });

    it('try again at the next request when a read fails, the search still answering', async () => {
        const titles = load();
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        const all = jest
            .fn()
            .mockRejectedValueOnce(new Error('synthetic busy database'))
            .mockResolvedValue(ODYSSEY);
        const db = { all } as unknown as AppDatabase;
        try {
            titles.readFrenchNamesOnce(db);
            await expect(
                titles.providerTitlesNamedLike('odyssee')
            ).resolves.toEqual(new Map());
            expect(warn).toHaveBeenCalledTimes(1);

            titles.readFrenchNamesOnce(db);
            expect(all).toHaveBeenCalledTimes(2);
            const found = await titles.providerTitlesNamedLike('odyssee');
            expect([...found.keys()]).toEqual(['FR - The Odyssey (2026)']);
            titles.readFrenchNamesOnce(db);
            expect(all).toHaveBeenCalledTimes(2);
        } finally {
            warn.mockRestore();
        }
    });
});
