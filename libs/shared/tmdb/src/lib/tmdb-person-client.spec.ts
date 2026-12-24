import { TmdbApiClient } from './tmdb-api-client';
import { TmdbMemoryCache } from './tmdb-memory-cache';
import { TmdbPersonClient } from './tmdb-person-client';
import {
    mapPersonFilmography,
    mapPersonProfile,
    pickCreators,
} from './tmdb-person';
const runtime = {
    isEnabled: () => true,
    apiKey: () => 'fixture',
    language: () => 'ru-RU',
    appLanguage: () => 'ru',
};
afterEach(() => jest.restoreAllMocks());
it('fetches combined credits once per person/language and forwards cancellation', async () => {
    const abort = new AbortController();
    const fetch = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async (input, options) => {
            expect(options?.signal).toBe(abort.signal);
            const asked = new URL(String(input)).searchParams;
            expect(asked.get('append_to_response')).toBe(
                asked.get('language') === 'en-US'
                    ? 'combined_credits'
                    : 'combined_credits,translations'
            );
            return Response.json({ id: 10, name: 'Actor' });
        });
    const cache = new TmdbMemoryCache();
    const api = new TmdbApiClient(abort.signal);
    const person = new TmdbPersonClient(runtime, api, cache);
    expect(await person.getPersonDetails(10)).toMatchObject({ name: 'Actor' });
    await person.getPersonDetails(10);
    expect(fetch).toHaveBeenCalledTimes(1);
    await new TmdbPersonClient(
        { ...runtime, language: () => 'en-US' },
        api,
        cache
    ).getPersonDetails(10);
    expect(fetch).toHaveBeenCalledTimes(2);
});
it('disabled/invalid lookups make no request, and API failures are sanitized and retryable', async () => {
    const fetch = jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response('', { status: 401 }))
        .mockImplementation(async () => Response.json({ id: 10 }));
    const cache = new TmdbMemoryCache();
    const api = new TmdbApiClient();
    const report = jest.fn();
    const client = new TmdbPersonClient(runtime, api, cache, report);
    expect(await client.getPersonDetails(-1)).toBeNull();
    expect(
        await new TmdbPersonClient(
            { ...runtime, isEnabled: () => false },
            api,
            cache
        ).getPersonDetails(10)
    ).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(await client.getPersonDetails(10)).toBeNull();
    expect(report).toHaveBeenCalledWith('TMDB person enrichment failed.');
    expect(await client.getPersonDetails(10)).toMatchObject({ id: 10 });
});
describe('a person asked before the click (5-FICHES-ACTEUR-AVANT-LE-CLIC-F4)', () => {
    const clientOf = (cache = new TmdbMemoryCache()) =>
        new TmdbPersonClient(runtime, new TmdbApiClient(), cache);
    const answers = () =>
        jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
            Response.json({
                id: Number(/person.(\d+)/.exec(`${input}`)?.[1]),
            })
        );

    it('gives the click the answer on its way, and asks TMDB once', async () => {
        let land: (answer: Response) => void = () => undefined;
        const fetch = jest
            .spyOn(globalThis, 'fetch')
            .mockReturnValue(new Promise((resolve) => (land = resolve)));
        const client = clientOf();
        client.askAhead(10);
        client.askAhead(10);
        const clicked = client.getPersonDetails(10);
        await new Promise((resolve) => setTimeout(resolve));
        expect(fetch).toHaveBeenCalledTimes(1);

        land(Response.json({ id: 10, name: 'Actor' }));
        expect(await clicked).toMatchObject({ name: 'Actor' });
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('keeps an answer already here for the click, without reading the cache again', async () => {
        answers();
        const cache = new TmdbMemoryCache();
        const read = jest.spyOn(cache, 'get');
        const client = clientOf(cache);
        client.askAhead(10);
        await new Promise((resolve) => setTimeout(resolve));
        expect(read).toHaveBeenCalledTimes(1);

        expect(await client.getPersonDetails(10)).toEqual({ id: 10 });
        expect(read).toHaveBeenCalledTimes(1);
        // Taken once: the next opening reads the cache, whose rows expire.
        await client.getPersonDetails(10);
        expect(read).toHaveBeenCalledTimes(2);
    });

    const failsOnce = () =>
        jest
            .spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(new Response('', { status: 500 }))
            .mockImplementation(async () => Response.json({ id: 10 }));

    it('lets the click ask by itself when the one on its way fails', async () => {
        const fetch = failsOnce();
        const client = clientOf();
        client.askAhead(10);
        expect(await client.getPersonDetails(10)).toEqual({ id: 10 });
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('forgets the one that failed: the next rest asks again', async () => {
        const fetch = failsOnce();
        const client = clientOf();
        for (const asked of [1, 2]) {
            client.askAhead(10);
            await new Promise((resolve) => setTimeout(resolve));
            expect(fetch).toHaveBeenCalledTimes(asked);
        }
        expect(await client.getPersonDetails(10)).toEqual({ id: 10 });
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('keeps the last five people asked ahead, each in its language', async () => {
        const fetch = answers();
        const cache = new TmdbMemoryCache();
        const read = jest.spyOn(cache, 'get');
        let language = 'fr-FR';
        const client = new TmdbPersonClient(
            { ...runtime, language: () => language },
            new TmdbApiClient(),
            cache
        );
        for (const id of [1, 2, 3, 4, 5, 6]) client.askAhead(id);
        await new Promise((resolve) => setTimeout(resolve));
        expect(fetch).toHaveBeenCalledTimes(6);
        read.mockClear();

        await client.getPersonDetails(2);
        expect(read).not.toHaveBeenCalled();
        await client.getPersonDetails(1);
        expect(read).toHaveBeenCalledTimes(1);
        language = 'en-US';
        await client.getPersonDetails(3);
        expect(read).toHaveBeenLastCalledWith('person', 'person:3', 'en-US');
    });

    it('asks nothing for a person without an id, nor with TMDB off', async () => {
        const fetch = answers();
        clientOf().askAhead(0);
        new TmdbPersonClient(
            { ...runtime, isEnabled: () => false },
            new TmdbApiClient(),
            new TmdbMemoryCache()
        ).askAhead(10);
        await new Promise((resolve) => setTimeout(resolve));
        expect(fetch).not.toHaveBeenCalled();
    });
});
describe('a biography TMDB has not in the app language (Hugo, TESTS.md, 20 Nov 2026: « certain ont rien »)', () => {
    const french = { ...runtime, language: () => 'fr-FR' };
    const requests = (fetch: jest.SpyInstance) =>
        fetch.mock.calls.map(([input]) => {
            const url = new URL(String(input));
            return [
                url.searchParams.get('language'),
                url.searchParams.get('append_to_response'),
            ];
        });
    const answer = (byLanguage: Record<string, string>) =>
        jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
            Response.json({
                id: 10,
                name: 'Actor',
                biography:
                    byLanguage[
                        new URL(String(input)).searchParams.get('language') ??
                            ''
                    ] ?? '',
            })
        );

    it('takes the English one, once, without the credits again, and the cache keeps it', async () => {
        const fetch = answer({
            'fr-FR': '',
            'en-US': 'Born in Lyon.\n\nActor.',
        });
        const client = new TmdbPersonClient(
            french,
            new TmdbApiClient(),
            new TmdbMemoryCache()
        );
        const person = await client.getPersonDetails(10);
        expect(person?.biography).toBe('Born in Lyon.\n\nActor.');
        expect(mapPersonProfile(person as never)).toMatchObject({
            biography: 'Born in Lyon.\n\nActor.',
            biographyLanguage: 'en',
        });
        expect(await client.getPersonDetails(10)).toEqual(person);
        expect(requests(fetch)).toEqual([
            ['fr-FR', 'combined_credits,translations'],
            ['en-US', null],
        ]);
    });

    // 5-TMDB-UNE-SEULE-DEMANDE-F6: the page waited for a second request.
    it.each([
        {
            said: 'the English one that came with the page',
            texts: [
                ['fr', 'FR', ''],
                ['en', 'GB', 'Born in Lyon (GB).'],
                ['en', 'US', 'Born in Lyon.'],
            ],
            biography: 'Born in Lyon.',
            mark: 'en',
        },
        {
            said: 'nothing when no English one came with it',
            texts: [
                ['de', 'DE', 'Geboren in Lyon.'],
                ['en', 'US', ' '],
            ],
            biography: '',
            mark: '',
        },
    ])(
        'shows $said, in one request, and keeps no translation',
        async ({ texts, biography, mark }) => {
            const fetch = jest
                .spyOn(globalThis, 'fetch')
                .mockImplementation(async () =>
                    Response.json({
                        id: 10,
                        name: 'Actor',
                        biography: '',
                        translations: {
                            translations: texts.map(
                                ([iso_639_1, iso_3166_1, text]) => ({
                                    iso_639_1,
                                    iso_3166_1,
                                    data: { biography: text },
                                })
                            ),
                        },
                    })
                );
            const cache = new TmdbMemoryCache();
            const client = new TmdbPersonClient(
                french,
                new TmdbApiClient(),
                cache
            );
            const person = {
                id: 10,
                name: 'Actor',
                biography,
                aurora_biography_language: mark,
            };
            expect(await client.getPersonDetails(10)).toEqual(person);
            const kept = await cache.get('person', 'person:10', 'fr-FR');
            expect(JSON.parse(kept?.payload ?? '')).toEqual(person);
            expect(await client.getPersonDetails(10)).toEqual(person);
            expect(fetch).toHaveBeenCalledTimes(1);
        }
    );

    it('keeps the French one when the English one comes with it', async () => {
        jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
            Response.json({
                id: 10,
                biography: 'Née à Lyon.',
                translations: {
                    translations: [
                        { iso_639_1: 'en', data: { biography: 'Born.' } },
                    ],
                },
            })
        );
        expect(
            await new TmdbPersonClient(
                french,
                new TmdbApiClient(),
                new TmdbMemoryCache()
            ).getPersonDetails(10)
        ).toEqual({ id: 10, biography: 'Née à Lyon.' });
    });

    // A reply without any biography field (the first test above) asks
    // nothing more either: TMDB writes '' when it has no text.
    it('keeps the French one, and asks nothing more when the app is in English', async () => {
        const fetch = answer({ 'fr-FR': 'Née à Lyon.', 'en-US': 'Born.' });
        const person = await new TmdbPersonClient(
            french,
            new TmdbApiClient(),
            new TmdbMemoryCache()
        ).getPersonDetails(10);
        expect(person?.biography).toBe('Née à Lyon.');
        expect(mapPersonProfile(person as never)).not.toHaveProperty(
            'biographyLanguage'
        );
        await new TmdbPersonClient(
            { ...runtime, language: () => 'en-US' },
            new TmdbApiClient(),
            new TmdbMemoryCache()
        ).getPersonDetails(11);
        expect(requests(fetch)).toEqual([
            ['fr-FR', 'combined_credits,translations'],
            ['en-US', 'combined_credits'],
        ]);
    });

    it('says nothing when English has none either, and does not ask again', async () => {
        const fetch = answer({});
        const client = new TmdbPersonClient(
            french,
            new TmdbApiClient(),
            new TmdbMemoryCache()
        );
        const person = await client.getPersonDetails(10);
        expect(person?.biography).toBe('');
        expect(mapPersonProfile(person as never)).not.toHaveProperty(
            'biographyLanguage'
        );
        await client.getPersonDetails(10);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('fills an empty biography cached before this fix, once', async () => {
        const fetch = answer({ 'en-US': 'Born.' });
        const cache = new TmdbMemoryCache();
        await cache.set({
            mediaType: 'person',
            lookupKey: 'person:10',
            language: 'fr-FR',
            tmdbId: 10,
            payload: JSON.stringify({ id: 10, name: 'Actor', biography: '' }),
        });
        const client = new TmdbPersonClient(french, new TmdbApiClient(), cache);
        expect((await client.getPersonDetails(10))?.biography).toBe('Born.');
        expect((await client.getPersonDetails(10))?.biography).toBe('Born.');
        expect(requests(fetch)).toEqual([['en-US', null]]);
    });

    it('still shows that cached person when keeping the filled one fails', async () => {
        answer({ 'en-US': 'Born.' });
        const cache = new TmdbMemoryCache();
        await cache.set({
            mediaType: 'person',
            lookupKey: 'person:10',
            language: 'fr-FR',
            tmdbId: 10,
            payload: JSON.stringify({ id: 10, name: 'Actor', biography: '' }),
        });
        jest.spyOn(cache, 'set').mockRejectedValue(new Error('disk full'));
        const report = jest.fn();
        const person = await new TmdbPersonClient(
            french,
            new TmdbApiClient(),
            cache,
            report
        ).getPersonDetails(10);
        expect(person).toMatchObject({ name: 'Actor', biography: 'Born.' });
        expect(report).not.toHaveBeenCalled();
    });

    it('keeps the person when the English request fails, and tries again next time', async () => {
        const fetch = jest
            .spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(
                Response.json({ id: 10, name: 'Actor', biography: '' })
            )
            .mockResolvedValueOnce(new Response('', { status: 500 }))
            .mockImplementation(async () =>
                Response.json({ id: 10, biography: 'Born.' })
            );
        const client = new TmdbPersonClient(
            french,
            new TmdbApiClient(),
            new TmdbMemoryCache()
        );
        expect(await client.getPersonDetails(10)).toMatchObject({
            name: 'Actor',
            biography: '',
        });
        expect((await client.getPersonDetails(10))?.biography).toBe('Born.');
        expect(fetch).toHaveBeenCalledTimes(3);
    });
});
describe('pickCreators', () => {
    it('keeps the first two with a person id and a name, each once', () => {
        expect(
            pickCreators([
                { name: 'Sans Id' },
                { name: 'A', tmdbPersonId: 1 },
                { name: 'A encore', tmdbPersonId: 1 },
                { name: ' ', tmdbPersonId: 5 },
                { name: 'B', tmdbPersonId: 2 },
                { name: 'C', tmdbPersonId: 3 },
            ] as unknown as Parameters<typeof pickCreators>[0])
        ).toEqual([
            { id: 1, name: 'A' },
            { id: 2, name: 'B' },
        ]);
        expect(pickCreators(undefined)).toEqual([]);
    });
});
it('TV can display all deduplicated acting/directing credits while Angular keeps its existing default limit', () => {
    const person = {
        id: 10,
        combined_credits: {
            cast: Array.from({ length: 100 }, (_, i) => ({
                id: i + 1,
                media_type: 'movie',
                title: `Film ${i + 1}`,
                original_title: `Original ${i + 1}`,
                release_date: '2020-01-01',
            })),
            crew: [
                {
                    id: 101,
                    media_type: 'movie',
                    title: 'Directed film',
                    job: 'Director',
                },
                {
                    id: 1,
                    media_type: 'movie',
                    title: 'Film 1',
                    job: 'Director',
                },
                {
                    id: 102,
                    media_type: 'movie',
                    title: 'Produced film',
                    job: 'Producer',
                },
            ],
        },
    };
    expect(mapPersonFilmography(person)).toHaveLength(80);
    const all = mapPersonFilmography(person, Infinity);
    expect(all).toHaveLength(101);
    expect(all.find((c) => c.tmdbId === 101)?.crewJob).toBe('Director');
    expect(all[0].originalTitle).toBe('Original 1');
});
