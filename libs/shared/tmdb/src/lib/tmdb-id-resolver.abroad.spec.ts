import { TmdbApiClient } from './tmdb-api-client';
import { TmdbIdResolver } from './tmdb-id-resolver';
import { TmdbMemoryCache } from './tmdb-memory-cache';

// 3R-AUSSI-EN-FRANCAIS-TITRE-TMDB (Hugo, 20 Dec 2026 at 01:55: « voir si on
// peut pas mettre un titre français avec le TMDB »): the sheet of a film of
// another language, without a TMDB number from its provider, finds the film
// its card found.
describe('the sheet of a title of another language', () => {
    const SUMMIT = {
        id: 728754,
        title: 'Gipfel der Götter',
        original_title: 'Le Sommet des dieux',
        release_date: '2021-09-22',
    };

    function sheet(answers: Record<string, unknown[]>) {
        const runtime = {
            isEnabled: () => true,
            apiKey: () => 'test-key',
            language: () => 'fr-FR',
            appLanguage: () => 'fr',
        };
        const api = new TmdbApiClient();
        const asked: string[] = [];
        jest.spyOn(api, 'searchMovie').mockImplementation(
            async (query, _year, language) => {
                asked.push(`${language}|${query}`);
                return (answers[`${language}|${query}`] ?? []) as never;
            }
        );
        const resolver = new TmdbIdResolver(
            runtime,
            api,
            new TmdbMemoryCache()
        );
        return { asked, resolver };
    }

    it('is searched in its own language once French and English missed', async () => {
        const { asked, resolver } = sheet({
            'de-DE|Gipfel der Götter': [SUMMIT],
        });
        const query = { title: 'DE - Gipfel der Götter (2021)' };
        await expect(resolver.resolveBySearch('movie', query)).resolves.toBe(
            728754
        );
        expect(asked).toEqual([
            'fr-FR|Gipfel der Götter',
            'en-US|Gipfel der Götter',
            'de-DE|Gipfel der Götter',
        ]);
        // Opened again: the verdicts are kept, nothing is asked.
        await expect(resolver.resolveBySearch('movie', query)).resolves.toBe(
            728754
        );
        expect(asked).toHaveLength(3);
    });

    it('reads the label of the list name when the sheet’s own has none', async () => {
        const { resolver } = sheet({ 'de-DE|Gipfel der Götter': [SUMMIT] });
        await expect(
            resolver.resolveBySearch('movie', {
                title: 'Gipfel der Götter',
                year: 2021,
                matchIdentity: { title: 'DE - Gipfel der Götter (2021)' },
            })
        ).resolves.toBe(728754);
    });

    it('a French title, and one without a label, are searched as before', async () => {
        for (const title of [
            'FR - Gipfel der Götter (2021)',
            'Gipfel der Götter (2021)',
        ]) {
            const { asked, resolver } = sheet({
                'de-DE|Gipfel der Götter': [SUMMIT],
            });
            await expect(
                resolver.resolveBySearch('movie', { title })
            ).resolves.toBeNull();
            expect(asked).toEqual([
                'fr-FR|Gipfel der Götter',
                'en-US|Gipfel der Götter',
            ]);
        }
    });

    it('asks nothing more for a film French already finds', async () => {
        const { asked, resolver } = sheet({
            'fr-FR|Gipfel der Götter': [SUMMIT],
        });
        await expect(
            resolver.resolveBySearch('movie', {
                title: 'DE - Gipfel der Götter (2021)',
            })
        ).resolves.toBe(728754);
        expect(asked).toEqual(['fr-FR|Gipfel der Götter']);
    });
});
