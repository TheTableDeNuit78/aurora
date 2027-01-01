import type { HeardFrenchEntry } from './french-audio.util';
import { parseHeardFrenchCopies } from './heard-french-copies-kept.util';
import {
    heardFrenchCopies,
    heardFrenchCopiesSteps,
    type HeardFrenchCopyRow,
} from './heard-french-copies.util';
import type { FrenchAudioVerdict } from './sheet-audio.util';

const row = (
    xtreamId: number,
    title: string,
    categoryName = 'VOD - ACTION [FR]',
    type = 'movie'
): HeardFrenchCopyRow => ({ type, xtreamId, title, categoryName });

const heard = (
    n: string,
    v: FrenchAudioVerdict = 'french'
): HeardFrenchEntry => ({ f: true, v, n, t: 1 });

const NL = 'VOD - DRAMA [NL]';

// Hugo, 20 Dec 2026 at 01:16 to 01:25: the same film twice, « NL - … » under
// « Aussi en français » beside « FR - … », in any language.
describe('heardFrenchCopies', () => {
    it('finds the French copy of a heard title, with or without its year', () => {
        expect(
            heardFrenchCopies(
                [
                    row(1, 'NL - Heat (1995)', NL),
                    row(2, 'FR - Heat (1995)'),
                    row(3, 'DE - Les Misérables', NL),
                    row(4, 'FR - Les Miserables (2012)'),
                    row(5, 'FR-[4K] - Heat'),
                ],
                {
                    'movie:1': heard('NL - Heat (1995)'),
                    'movie:3': heard('DE - Les Misérables'),
                }
            )
        ).toEqual({
            'movie:1': {
                n: 'NL - Heat (1995)',
                c: [
                    [2, 'FR - Heat (1995)'],
                    [5, 'FR-[4K] - Heat'],
                ],
            },
            'movie:3': {
                n: 'DE - Les Misérables',
                c: [[4, 'FR - Les Miserables (2012)']],
            },
        });
    });

    // « AR - An Easy Girl » beside « FR - Une fille facile »: 102 of his 740.
    it("finds the copy that wears the film's French name, by TMDB's number", () => {
        const rows = [
            row(1, 'AR - An Easy Girl (2019)', 'VOD - FILMS [AR]'),
            row(2, 'FR - Une fille facile (2019)'),
            row(3, 'FR - Une fille facile (2020) HD'),
            row(4, 'FR - Une fille facile (2010)'),
            row(5, 'DE - Ein leichtes Mädchen (2019)', 'VOD - KINO [DE]'),
            row(6, 'FR - Une fille facile', 'SRS - [FR]', 'series'),
            row(7, 'FR - An Easy Girl (2019)'),
            row(8, 'FR - Another Film (2019)'),
        ];
        const title = 'AR - An Easy Girl (2019)';
        const tmdb = (type: string, name: string) =>
            /fille facile|Easy Girl|leichtes/.test(name)
                ? type === 'movie'
                    ? 583689
                    : 583690
                : undefined;
        expect(
            heardFrenchCopies(rows, { 'movie:1': heard(title) }, tmdb)
        ).toEqual({
            // A year apart at most; the same name and number counts once.
            'movie:1': {
                n: title,
                c: [
                    [2, 'FR - Une fille facile (2019)'],
                    [3, 'FR - Une fille facile (2020) HD'],
                    [7, 'FR - An Easy Girl (2019)'],
                ],
            },
        });
        // No number known: the name alone, as before.
        expect(heardFrenchCopies(rows, { 'movie:1': heard(title) })).toEqual({
            'movie:1': { n: title, c: [[7, 'FR - An Easy Girl (2019)']] },
        });
    });

    it('takes a title without a tag for French only in a French category', () => {
        const copiesOf = (categoryName: string) =>
            heardFrenchCopies(
                [row(1, 'NL - Heat', NL), row(2, 'Heat (1995)', categoryName)],
                { 'movie:1': heard('NL - Heat') }
            );
        expect(Object.keys(copiesOf('VOD - ACTION [FR]'))).toEqual(['movie:1']);
        expect(Object.keys(copiesOf('FILMS QUEBEC'))).toEqual(['movie:1']);
        // Shown, but nothing says its sound.
        expect(copiesOf('VOD - ACTION')).toEqual({});
    });

    it.each([
        ['another year, another film', row(2, 'FR - Heat (1986)')],
        ['another kind', row(2, 'FR - Heat (1995)', 'SRS - [FR]', 'series')],
        ['another name', row(2, 'FR - Heat 2 (1995)')],
        ['subtitled only', row(2, 'FR - Heat (1995) [VOSTFR]')],
        ['a subtitled category', row(2, 'FR - Heat (1995)', 'VOD | VOSTFR')],
        ['a category hidden for its language', row(2, 'FR - Heat (1995)', NL)],
        ['another language', row(2, 'DE - Heat (1995)')],
        ['a country of several languages', row(2, 'BE - Heat (1995)')],
    ])('keeps both titles: %s', (_why, copy) => {
        expect(
            heardFrenchCopies([row(1, 'NL - Heat (1995)', NL), copy], {
                'movie:1': heard('NL - Heat (1995)'),
            })
        ).toEqual({});
    });

    it('asks only of a title heard in French under its name of today', () => {
        const rows = [
            row(1, 'NL - Heat (1995)', NL),
            row(2, 'FR - Heat (1995)'),
        ];
        expect(
            heardFrenchCopies(rows, {
                'movie:1': heard('NL - Heat (1995)', 'other'),
            })
        ).toEqual({});
        expect(
            heardFrenchCopies(rows, { 'movie:1': heard('NL - Heat') })
        ).toEqual({});
        expect(heardFrenchCopies(rows, {})).toEqual({});
    });

    // « AR - … » and « NF - The Masked Scammer (2022) », both « FR » under
    // « Aussi en français »: 25 films of his base (Hugo, 20 Dec 2026, 16:19).
    describe('two titles heard, no French copy', () => {
        const AR = 'VOD - FILMS [AR]';

        it('tells each the ones before it: the sound read first, then the oldest', () => {
            expect(
                heardFrenchCopies(
                    [
                        row(9, 'NF - The Masked Scammer (2022)', NL),
                        row(4, 'AR - The Masked Scammer (2022)', AR),
                        row(6, 'DE - The Masked Scammer (2022) (MULTI)', NL),
                        row(7, 'NL - The Masked Scammer (2019)', NL),
                        row(8, 'NL - The Masked Scammer', NL),
                        row(4, 'AR - The Masked Scammer (2022)', NL),
                    ],
                    {
                        'movie:9': heard('NF - The Masked Scammer (2022)'),
                        'movie:4': heard('AR - The Masked Scammer (2022)'),
                        'movie:6': heard(
                            'DE - The Masked Scammer (2022) (MULTI)',
                            'unknown'
                        ),
                        'movie:7': heard('NL - The Masked Scammer (2019)'),
                        'movie:8': heard('NL - The Masked Scammer'),
                    }
                )
            ).toEqual({
                'movie:9': {
                    n: 'NF - The Masked Scammer (2022)',
                    c: [],
                    h: [[4, 'AR - The Masked Scammer (2022)']],
                },
                'movie:6': {
                    n: 'DE - The Masked Scammer (2022) (MULTI)',
                    c: [],
                    h: [
                        [4, 'AR - The Masked Scammer (2022)'],
                        [9, 'NF - The Masked Scammer (2022)'],
                    ],
                },
            });
        });

        it("knows them by TMDB's number under two names, a year apart at most", () => {
            const rows = [
                row(1, 'AR - An Easy Girl (2019)', AR),
                row(2, 'DE - Ein leichtes Mädchen (2020)', NL),
                row(3, 'NL - Een makkelijk meisje (2012)', NL),
            ];
            const all = {
                'movie:1': heard('AR - An Easy Girl (2019)'),
                'movie:2': heard('DE - Ein leichtes Mädchen (2020)'),
                'movie:3': heard('NL - Een makkelijk meisje (2012)'),
            };
            const copies = heardFrenchCopies(rows, all, () => 583689);
            expect(copies).toEqual({
                'movie:2': {
                    n: 'DE - Ein leichtes Mädchen (2020)',
                    c: [],
                    h: [[1, 'AR - An Easy Girl (2019)']],
                },
            });
            expect(parseHeardFrenchCopies(JSON.stringify(copies))).toEqual(
                copies
            );
            expect(heardFrenchCopies(rows, all)).toEqual({});
        });
    });

    // The phone's search lets a touch go in between, and the next letter stop it.
    it('reads a few rows at a step, for the same copies', () => {
        const rows = [
            row(1, 'NL - Heat (1995)', NL),
            ...Array.from({ length: 998 }, (_, at) =>
                row(at + 2, `FR - Film ${at}`)
            ),
            row(1000, 'FR - Heat (1995)'),
        ];
        const his = { 'movie:1': heard('NL - Heat (1995)') };
        const steps = heardFrenchCopiesSteps(rows, his);
        let taken = 0;
        let step = steps.next();
        for (; !step.done; step = steps.next()) taken += 1;
        // Every row twice: those heard, then their copies.
        expect(taken).toBe(10);
        expect(step.value).toEqual({
            'movie:1': {
                n: 'NL - Heat (1995)',
                c: [[1000, 'FR - Heat (1995)']],
            },
        });
        expect(heardFrenchCopies(rows, his)).toEqual(step.value);
    });

    it('never takes a title for its own copy, moved to a French category since', () => {
        expect(
            heardFrenchCopies([row(1, 'Heat (1995)')], {
                'movie:1': heard('Heat (1995)'),
            })
        ).toEqual({});
    });

    it('reads a row back, and drops what it cannot read', () => {
        const copies = heardFrenchCopies(
            [row(1, 'NL - Heat', NL), row(2, 'FR - Heat')],
            { 'movie:1': heard('NL - Heat') }
        );
        expect(parseHeardFrenchCopies(JSON.stringify(copies))).toEqual(copies);
        expect(
            parseHeardFrenchCopies(
                JSON.stringify({
                    'movie:x': { n: 'a', c: [[1, 'b']] },
                    'movie:1': { c: [[1, 'b']] },
                    'movie:2': { n: 'a', c: 'b' },
                    'movie:3': { n: 'a', c: [['1', 'b'], [2], null] },
                    'series:4': { n: 'a', c: [null, [5, 'b']] },
                    'movie:5': null,
                })
            )
        ).toEqual({ 'series:4': { n: 'a', c: [[5, 'b']] } });
        for (const broken of [null, '', '{', '[]', '"x"', 'null'])
            expect(parseHeardFrenchCopies(broken)).toEqual({});
    });
});
