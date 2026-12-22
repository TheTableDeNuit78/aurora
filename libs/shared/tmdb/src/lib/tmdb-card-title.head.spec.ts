import { TmdbApiError } from './tmdb-api-client';
import { resolveCardTitle } from './tmdb-card-title';
import { providerTitleHead } from './tmdb-title-head';
import type { TmdbSearchResult } from './tmdb.types';

// 3B-TITRES-TMDB-SOUS-TITRE (7 Dec 2026): a name TMDB does not know with its
// subtitle (« NF - Tiger King: Murder, Mayhem and Madness ») found nothing —
// 33 cards of the real catalogue (29 Nov 2026). The head before « : » or a
// spaced dash is asked last, only when the provider's poster is TMDB's own
// file, and taken only when that file proves it (« Power Rangers », whose
// poster is not the provider's, is a miss); a TMDB name that is only the
// head is never worn (« Over the Top »).

const LRM = String.fromCharCode(0x200e);
const RLM = String.fromCharCode(0x200f);
const TK = 'NF - Tiger King: Murder, Mayhem and Madness';
const TK_POSTER = 'https://image.tmdb.org/t/p/w500/tk-provider.jpg';
const CF_POSTER = 'https://image.tmdb.org/t/p/w500/cosmic-fury.jpg';

const TIGER_KING: Record<string, TmdbSearchResult[]> = {
    'Tiger King': [
        {
            id: 99,
            name: 'Le Roi des tigres',
            original_name: 'Tiger King',
            first_air_date: '2020-03-20',
            poster_path: '/fr.jpg',
        },
    ],
};
const TIGER_KING_FILES: Record<number, string[]> = {
    99: ['/fr.jpg', '/tk-provider.jpg'],
};

/** A search answered by its exact query, or a TMDB error for that query. */
function fakeApi(
    answers: Record<string, TmdbSearchResult[] | TmdbApiError>,
    files: Record<number, string[] | TmdbApiError> = {}
) {
    const asked: string[] = [];
    const answer = async (
        query: string,
        year: number | null,
        language: string,
        apiKey: string
    ): Promise<TmdbSearchResult[]> => {
        // Any key but the pass's own is refused, as TMDB would (401).
        if (apiKey !== 'key') throw new TmdbApiError(401, 'Unauthorized');
        asked.push(`${query}|${year}|${language}`);
        const found = answers[query];
        if (found instanceof TmdbApiError) throw found;
        return found ?? [];
    };
    return {
        asked,
        api: {
            searchMovie: jest.fn(answer),
            searchTv: jest.fn(answer),
            getPosterFiles: jest.fn(
                async (
                    mediaType: 'movie' | 'tv',
                    tmdbId: number,
                    apiKey: string
                ): Promise<string[]> => {
                    // Any key but the pass's own is refused, as TMDB would (401).
                    if (apiKey !== 'key') {
                        throw new TmdbApiError(401, 'Unauthorized');
                    }
                    const kept = files[tmdbId];
                    if (kept instanceof TmdbApiError) throw kept;
                    return kept ?? [];
                }
            ),
        },
    };
}

describe('providerTitleHead (3B-TITRES-TMDB-SOUS-TITRE)', () => {
    it('E1 — cuts at the first « : » or spaced dash, and refuses the rest', () => {
        expect(providerTitleHead('NF - Power Rangers: Cosmic Fury')).toBe(
            'Power Rangers'
        );
        expect(
            providerTitleHead("FR - Tarzan 2 : L'Enfance d'un héros (2005)")
        ).toBe('Tarzan 2');
        expect(providerTitleHead('FR - Vaka - Les Éveillés (2026) (SE)')).toBe(
            'Vaka'
        );
        expect(
            providerTitleHead(`${LRM}FR - Over the Top : Bras de fer (1987)`)
        ).toBe('Over the Top');
        expect(providerTitleHead('FR - Spider-Man (2002)')).toBeNull();
        expect(providerTitleHead('FR - Re:Zero')).toBeNull();
        expect(providerTitleHead('FR - The Odyssey (2026)')).toBeNull();
        expect(providerTitleHead('FR - 24 : Live Another Day')).toBeNull();
    });

    it('E1 b — every dash, the first separator, and each refusal', () => {
        // « – » and « — » between two spaces cut as « - » does
        expect(providerTitleHead('FR - Vaka – Les Éveillés (2026)')).toBe(
            'Vaka'
        );
        expect(providerTitleHead('FR - Vaka — Les Éveillés (2026)')).toBe(
            'Vaka'
        );
        // no language prefix
        expect(
            providerTitleHead('Tiger King: Murder, Mayhem and Madness')
        ).toBe('Tiger King');
        // the first separator, whichever it is
        expect(providerTitleHead('FR - Alien : Romulus - Director')).toBe(
            'Alien'
        );
        expect(providerTitleHead('FR - Alien - Romulus : Director')).toBe(
            'Alien'
        );
        // what follows the separator has no letter
        expect(providerTitleHead('FR - Rocky : 2')).toBeNull();
        expect(providerTitleHead('FR - Rocky - (1976)')).toBeNull();
        expect(providerTitleHead('FR - Rocky - 2')).toBeNull();
        // an empty head
        expect(providerTitleHead('FR - : Le retour')).toBeNull();
        // a dash with no space before or after it, or a colon with no space
        // after it, is no separator
        expect(providerTitleHead('FR - Rocky -Balboa')).toBeNull();
        expect(providerTitleHead('FR - Rocky- Balboa')).toBeNull();
        expect(providerTitleHead('FR - Rocky:Balboa')).toBeNull();
        // no separator at all
        expect(providerTitleHead('')).toBeNull();
        // the head reads as the whole name once cleaned: already searched
        expect(providerTitleHead('FR - Rocky - HEVC')).toBeNull();
        expect(providerTitleHead('NF - Tiger King - Saison 2')).toBeNull();
        // a short capital tag before « : » is read as a language prefix
        expect(providerTitleHead('FBI: Most Wanted - Le Retour')).toBe(
            'Most Wanted'
        );
        // invisible direction marks are dropped before the cut
        expect(providerTitleHead(`${RLM}FR - Vaka – Les Éveillés (2026)`)).toBe(
            'Vaka'
        );
    });
});

describe('resolveCardTitle — the head of a subtitled name (3B-TITRES-TMDB-SOUS-TITRE)', () => {
    it('E2 — Tiger King: the head asked last and once, proven by every poster, wears the French name', async () => {
        const { api, asked } = fakeApi(TIGER_KING, TIGER_KING_FILES);
        await expect(
            resolveCardTitle(api, 'key', 'fr-FR', 'tv', TK, TK_POSTER)
        ).resolves.toEqual({
            tmdbId: 99,
            title: 'Le Roi des tigres',
            poster: '/fr.jpg',
            original: 'Tiger King',
        });
        expect(asked[asked.length - 1]).toBe('Tiger King|null|fr-FR');
        expect(asked.filter((q) => q.startsWith('Tiger King|')).length).toBe(1);
        expect(api.getPosterFiles).toHaveBeenCalledTimes(1);
        expect(api.getPosterFiles).toHaveBeenCalledWith('tv', 99, 'key');
    });

    it('E3 — Over the Top: proven by its poster_path; a TMDB name that is only the head is not worn', async () => {
        const { api, asked } = fakeApi({
            'Over the Top': [
                {
                    id: 5,
                    title: 'Over the Top',
                    original_title: 'Over the Top',
                    release_date: '1987-02-13',
                    poster_path: '/ott.jpg',
                },
            ],
        });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'movie',
                'FR - Over the Top : Bras de fer (1987)',
                'https://image.tmdb.org/t/p/w342/ott.jpg'
            )
        ).resolves.toEqual({ tmdbId: 5, title: null, poster: '/ott.jpg' });
        expect(api.getPosterFiles).not.toHaveBeenCalled();
        expect(asked[asked.length - 1]).toBe('Over the Top|null|fr-FR');
        expect(asked.filter((q) => q.startsWith('Over the Top|')).length).toBe(
            1
        );
    });

    it('E4 — Power Rangers: the 1993 series alone at the head, not the owner of the provider poster, is refused', async () => {
        const { api, asked } = fakeApi(
            {
                'Power Rangers': [
                    {
                        id: 3874,
                        name: 'Power Rangers',
                        original_name: 'Power Rangers',
                        first_air_date: '1993-08-28',
                        poster_path: '/pr-1993.jpg',
                    },
                ],
            },
            { 3874: ['/pr-1993.jpg', '/pr-other.jpg'] }
        );
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'tv',
                'NF - Power Rangers: Cosmic Fury',
                CF_POSTER
            )
        ).resolves.toEqual({ tmdbId: null, title: null });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'tv',
                'NF - Power Rangers: Cosmic Fury (2023)',
                CF_POSTER
            )
        ).resolves.toEqual({ tmdbId: null, title: null });
        // Both heads asked in the pass's language, never in English.
        expect(asked.filter((q) => q.startsWith('Power Rangers|'))).toEqual([
            'Power Rangers|null|fr-FR',
            'Power Rangers|null|fr-FR',
        ]);
        expect(api.getPosterFiles).toHaveBeenCalledWith('tv', 3874, 'key');
        expect(api.getPosterFiles).toHaveBeenCalledTimes(2);
    });

    it('E5 — no TMDB poster at the provider: the head is never asked', async () => {
        const { api, asked } = fakeApi(TIGER_KING, TIGER_KING_FILES);
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'tv',
                TK,
                'http://provider.example/tk.jpg'
            )
        ).resolves.toEqual({ tmdbId: null, title: null });
        expect(asked.some((q) => q.startsWith('Tiger King|'))).toBe(false);
        expect(asked.length).toBeGreaterThan(0);
        // Only the whole name, in the card's language then in English.
        expect(asked).toEqual([
            'Tiger King Murder Mayhem and Madness|null|fr-FR',
            'Tiger King Murder Mayhem and Madness|null|en-US',
        ]);
        expect(api.getPosterFiles).not.toHaveBeenCalled();
    });

    it('E6 — ambiguous: two owners of the file, or more than 8 namesakes, is a miss; 8 are still asked', async () => {
        const two = fakeApi(
            {
                Luz: [
                    {
                        id: 7,
                        name: 'Luz',
                        original_name: 'Luz',
                        first_air_date: '2019-01-01',
                        poster_path: '/a.jpg',
                    },
                    {
                        id: 8,
                        name: 'Luz',
                        original_name: 'Luz',
                        first_air_date: '2021-01-01',
                        poster_path: '/b.jpg',
                    },
                ],
            },
            { 7: ['/luz.jpg'], 8: ['/luz.jpg'] }
        );
        await expect(
            resolveCardTitle(
                two.api,
                'key',
                'fr-FR',
                'tv',
                'NF - Luz: The Light Of The Heart',
                'https://image.tmdb.org/t/p/w500/luz.jpg'
            )
        ).resolves.toEqual({ tmdbId: null, title: null });
        expect(two.asked[two.asked.length - 1]).toBe('Luz|null|fr-FR');
        expect(two.api.getPosterFiles).toHaveBeenCalledTimes(2);
        expect(two.api.getPosterFiles).toHaveBeenCalledWith('tv', 7, 'key');
        expect(two.api.getPosterFiles).toHaveBeenCalledWith('tv', 8, 'key');

        const nineLuz: TmdbSearchResult[] = [];
        for (let id = 1; id <= 9; id++) {
            nineLuz.push({
                id,
                name: 'Luz',
                original_name: 'Luz',
                first_air_date: `${2010 + id}-01-01`,
                poster_path: `/s${id}.jpg`,
            });
        }
        const nine = fakeApi({ Luz: nineLuz });
        await expect(
            resolveCardTitle(
                nine.api,
                'key',
                'fr-FR',
                'tv',
                'NF - Luz: The Light Of The Heart',
                'https://image.tmdb.org/t/p/w500/luz.jpg'
            )
        ).resolves.toEqual({ tmdbId: null, title: null });
        expect(nine.asked).toContain('Luz|null|fr-FR');
        expect(nine.api.getPosterFiles).not.toHaveBeenCalled();

        const eight = fakeApi(
            { Luz: nineLuz.slice(0, 8) },
            { 8: ['/luz.jpg'] }
        );
        const atCap = await resolveCardTitle(
            eight.api,
            'key',
            'fr-FR',
            'tv',
            'NF - Luz: The Light Of The Heart',
            'https://image.tmdb.org/t/p/w500/luz.jpg'
        );
        expect(atCap).toEqual({ tmdbId: 8, title: null, poster: '/s8.jpg' });
        expect(eight.api.getPosterFiles).toHaveBeenCalledWith('tv', 8, 'key');
        expect(eight.api.getPosterFiles).toHaveBeenCalledTimes(8);
    });

    it('E6 c — more than 8 namesakes, one alone wearing the provider file as poster_path: that one, no /images', async () => {
        const nineLuz: TmdbSearchResult[] = [];
        for (let id = 1; id <= 9; id++) {
            nineLuz.push({
                id,
                name: 'Luz',
                original_name: 'Luz',
                first_air_date: `${2010 + id}-01-01`,
                poster_path: id === 9 ? '/luz.jpg' : `/s${id}.jpg`,
            });
        }
        const { api, asked } = fakeApi({ Luz: nineLuz });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'tv',
                'NF - Luz: The Light Of The Heart',
                'https://image.tmdb.org/t/p/w500/luz.jpg'
            )
        ).resolves.toEqual({ tmdbId: 9, title: null, poster: '/luz.jpg' });
        expect(asked[asked.length - 1]).toBe('Luz|null|fr-FR');
        expect(api.getPosterFiles).not.toHaveBeenCalled();
    });

    it('E6 b — two namesakes wear the provider file as poster_path: a miss, no /images', async () => {
        const { api, asked } = fakeApi({
            Luz: [
                {
                    id: 7,
                    name: 'Luz',
                    original_name: 'Luz',
                    first_air_date: '2019-01-01',
                    poster_path: '/luz.jpg',
                },
                {
                    id: 8,
                    name: 'Luz',
                    original_name: 'Luz',
                    first_air_date: '2021-01-01',
                    poster_path: '/luz.jpg',
                },
            ],
        });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'tv',
                'NF - Luz: The Light Of The Heart',
                'https://image.tmdb.org/t/p/w500/luz.jpg'
            )
        ).resolves.toEqual({ tmdbId: null, title: null });
        expect(asked[asked.length - 1]).toBe('Luz|null|fr-FR');
        expect(api.getPosterFiles).not.toHaveBeenCalled();
    });

    it('E3 b — two namesakes, only one wears the provider file: that one, no /images', async () => {
        const { api, asked } = fakeApi({
            Luz: [
                {
                    id: 7,
                    name: 'Luz',
                    original_name: 'Luz',
                    first_air_date: '2019-01-01',
                    poster_path: '/luz.jpg',
                },
                {
                    id: 8,
                    name: 'Luz',
                    original_name: 'Luz',
                    first_air_date: '2021-01-01',
                    poster_path: '/b.jpg',
                },
            ],
        });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'tv',
                'NF - Luz: The Light Of The Heart',
                'https://image.tmdb.org/t/p/w500/luz.jpg'
            )
        ).resolves.toEqual({ tmdbId: 7, title: null, poster: '/luz.jpg' });
        expect(asked[asked.length - 1]).toBe('Luz|null|fr-FR');
        expect(api.getPosterFiles).not.toHaveBeenCalled();
    });

    it('E7 — found by its whole name: the head is never asked', async () => {
        const { api, asked } = fakeApi({
            'Star Trek Section 31': [
                {
                    id: 1114894,
                    title: 'Star Trek : Section 31',
                    original_title: 'Star Trek: Section 31',
                    release_date: '2025-01-24',
                },
            ],
        });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'movie',
                'FR - Star Trek: Section 31 (2025)',
                'https://image.tmdb.org/t/p/w500/st.jpg'
            )
        ).resolves.toEqual({ tmdbId: 1114894, title: null, poster: null });
        expect(asked.some((q) => q.startsWith('Star Trek|'))).toBe(false);
    });

    it("E8 a — the head's search failing (503) goes up to the caller", async () => {
        const unavailable = new TmdbApiError(503, 'Unavailable');
        const { api } = fakeApi({ 'Tiger King': unavailable });
        await expect(
            resolveCardTitle(api, 'key', 'fr-FR', 'tv', TK, TK_POSTER)
        ).rejects.toBe(unavailable);
    });

    it('E8 b — a candidate TMDB no longer knows (404) keeps no file: a miss, no error', async () => {
        const { api } = fakeApi(TIGER_KING, {
            99: new TmdbApiError(404, 'Not Found'),
        });
        await expect(
            resolveCardTitle(api, 'key', 'fr-FR', 'tv', TK, TK_POSTER)
        ).resolves.toEqual({ tmdbId: null, title: null });
        expect(api.getPosterFiles).toHaveBeenCalledWith('tv', 99, 'key');
        // asked once: a 404 is never asked again
        expect(api.getPosterFiles).toHaveBeenCalledTimes(1);
    });

    it('E8 c — any other error of the posters (429) goes up to the caller', async () => {
        const busy = new TmdbApiError(429, 'Too Many Requests');
        const { api } = fakeApi(TIGER_KING, { 99: busy });
        await expect(
            resolveCardTitle(api, 'key', 'fr-FR', 'tv', TK, TK_POSTER)
        ).rejects.toBe(busy);
    });
});
