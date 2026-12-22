import {
    enrichedCast,
    fullCast,
    fullTvCast,
    pickAggregateRole,
    limitCast,
    unifiedTvCast,
} from './tmdb-credits';
import { trimDetailsForCache } from './tmdb-cache-payload';
import type { TmdbTvDetails } from './tmdb.types';

const topCast = (...args: Parameters<typeof fullCast>) =>
    limitCast(fullCast(...args));

describe('TMDB credits', () => {
    it('renders the same selected role from fresh and trimmed cache payloads', () => {
        const roles = [
            { character: 'Visitor', episode_count: 1 },
            { character: 'Guide', episode_count: 8 },
            { character: '', episode_count: 20 },
        ];
        const details: TmdbTvDetails = {
            id: 101,
            name: 'Example Series',
            aggregate_credits: {
                cast: [{ id: 11, name: 'Example Performer', roles }],
            },
        };
        const original = structuredClone(details);

        const cached = trimDetailsForCache(details) as TmdbTvDetails;
        const cast = unifiedTvCast(details);

        expect(pickAggregateRole({ roles })).toBe(roles[1]);
        expect(cast).toEqual([
            expect.objectContaining({ id: 11, character: 'Guide' }),
        ]);
        expect(unifiedTvCast(cached)).toEqual(cast);
        expect(enrichedCast(cast)).toEqual([
            expect.objectContaining({
                name: 'Example Performer',
                character: 'Guide',
                tmdbPersonId: 11,
            }),
        ]);
        expect(details).toEqual(original);
    });

    it('preserves billing order for legacy payloads without aggregate credits', () => {
        const later = { id: 11, name: 'Example Performer A', order: 2 };
        const first = { id: 12, name: 'Example Performer B', order: 1 };
        const details: TmdbTvDetails = {
            id: 101,
            credits: { cast: [later, first] },
        };

        expect(unifiedTvCast(details)).toEqual([first, later]);
        expect(topCast(details.credits)).toEqual([first, later]);
        expect(details.credits?.cast).toEqual([later, first]);
    });

    it('keeps top-billed new arrivals visible when the aggregate cast fills the display limit', () => {
        const aggregate = Array.from({ length: 10 }, (_, index) => ({
            id: index + 1,
            name: `Example Regular ${index}`,
            order: index,
            roles: [{ character: 'Guide', episode_count: 8 }],
        }));
        const arrivals = Array.from({ length: 4 }, (_, index) => ({
            id: index + 11,
            name: `Example Arrival ${index}`,
            order: index,
        }));
        const details: TmdbTvDetails = {
            id: 101,
            aggregate_credits: { cast: aggregate },
            credits: { cast: [aggregate[0], ...[...arrivals].reverse()] },
        };

        expect(unifiedTvCast(details).map(({ id }) => id)).toEqual([
            1, 2, 3, 4, 5, 6, 7, 11, 12, 13,
        ]);
        expect(details.credits?.cast?.map(({ id }) => id)).toEqual([
            1, 14, 13, 12, 11,
        ]);
    });

    // C154 a (Hugo, 27 Nov 2026 at 02:25): « tout les acteurs. sans se
    // trompe sur les acteurs ».
    describe('the whole cast', () => {
        const actor = (index: number) => ({
            id: 500 + index,
            name: `Example Actor ${index}`,
            character: `Part ${index}`,
            order: index,
        });

        it('keeps every named actor of a film, in billing order', () => {
            const cast = Array.from({ length: 40 }, (_, index) => actor(index));
            const credits = { cast: [...cast].reverse() };

            expect(fullCast(credits).map(({ id }) => id)).toEqual(
                cast.map(({ id }) => id)
            );
            // The text line still stops at ten.
            expect(topCast(credits)).toHaveLength(10);
            expect(credits.cast[0].id).toBe(539);
        });

        it('lists a person once, the parts joined, and drops nameless rows', () => {
            const credits = {
                cast: [
                    {
                        id: 7,
                        name: 'Twin Actor',
                        character: 'Twin A',
                        order: 1,
                    },
                    {
                        id: 8,
                        name: 'Other Actor',
                        character: 'Friend',
                        order: 2,
                    },
                    {
                        id: 7,
                        name: 'Twin Actor',
                        character: 'Twin B',
                        order: 3,
                    },
                    {
                        id: 7,
                        name: 'Twin Actor',
                        character: 'Twin A',
                        order: 4,
                    },
                    { name: 'No Id Actor', character: 'Guard', order: 5 },
                    { name: ' no id  actor ', character: 'Guard 2', order: 6 },
                    { id: 9, name: '  ', order: 7 },
                ],
            };

            expect(fullCast(credits)).toEqual([
                expect.objectContaining({
                    id: 7,
                    character: 'Twin A / Twin B',
                }),
                expect.objectContaining({ id: 8, character: 'Friend' }),
                expect.objectContaining({
                    name: 'No Id Actor',
                    character: 'Guard / Guard 2',
                }),
            ]);
            expect(credits.cast[0].character).toBe('Twin A');
        });

        it('gives a series its whole run, then every newest-season arrival', () => {
            const aggregate = Array.from({ length: 14 }, (_, index) => ({
                ...actor(index),
                roles: [{ character: `Part ${index}`, episode_count: 3 }],
            }));
            const arrivals = Array.from({ length: 5 }, (_, index) => ({
                id: 900 + index,
                name: `Example Arrival ${index}`,
                order: index,
            }));
            const details: TmdbTvDetails = {
                id: 101,
                aggregate_credits: { cast: aggregate },
                credits: { cast: [aggregate[0], ...arrivals] },
            };

            expect(fullTvCast(details).map(({ id }) => id)).toEqual([
                ...aggregate.map(({ id }) => id),
                900,
                901,
                902,
                903,
                904,
            ]);
            expect(unifiedTvCast(details)).toHaveLength(10);
        });
    });
});
