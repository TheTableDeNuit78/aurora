import type { HeardFrenchEntry } from '@iptvnator/shared/interfaces';
import {
    serializeXtreamCategoryLanguageExceptions,
    xtreamCategoryLanguageExceptionsKey,
} from '@iptvnator/shared/interfaces/xtream-category-language-exceptions';
import { noteLanguageExceptionsWrite } from '../content-language-filter';
import {
    chooseCandidates,
    FRENCH_AUDIO_SAMPLE_SIZE,
    SPOKEN_LANGUAGES_PER_PASS,
} from './french-audio-candidates.operations';

// C142 a (Hugo, 25 Nov 2026 at 16:22: « je ne veux pas cacher un film en
// fr »): which hidden films and series the listening reads, and in what order.
const NOW = 1_800_000_000_000;
let nextId = 1;
const row = (
    title: string,
    categoryName: string,
    categoryXtreamId: number,
    type: 'movie' | 'series' = 'movie',
    xtreamId = nextId++
) => ({
    xtreamId,
    type,
    title,
    categoryName,
    categoryType: type === 'movie' ? ('movies' as const) : ('series' as const),
    categoryXtreamId,
});
const keys = (list: { type: string; xtreamId: number; step: number }[]) =>
    list.map((c) => `${c.step}:${c.type}:${c.xtreamId}`);

describe('chooseCandidates (C142 a)', () => {
    beforeEach(() => (nextId = 1));

    it('reads the names first, then Africa and the Maghreb, then a sample', () => {
        const named = row(
            'EN - Minimum Security (MULTI) (2026) (FR)',
            'VOD - NETFLIX [EN]',
            1
        );
        const african = row('AF - Le Lion (2020)', 'VOD - AFRICAN [AF]', 2);
        const maghreb = row('AR - البحر', 'VOD - أفلام مغربية', 3);
        const dutch = row('NL - Ghosts (1997)', 'VOD - DOCUMENTAIRE [NL]', 4);
        const shown = row('Les Choristes', 'VOD - FILMS [FR]', 5);

        const list = chooseCandidates(
            'p',
            [dutch, maghreb, shown, african, named],
            {}
        );

        expect(keys(list)).toEqual([
            `1:movie:${named.xtreamId}`,
            `2:movie:${maghreb.xtreamId}`,
            `2:movie:${african.xtreamId}`,
            `3:movie:${dutch.xtreamId}`,
        ]);
    });

    it('never reads a title whose French twin is shown; another copy comes last (C290 b)', () => {
        const list = chooseCandidates(
            'p',
            [
                row('FR - Minimum Security (2026)', 'VOD - FILMS [FR]', 1),
                row(
                    'EN - Minimum Security (MULTI) (2026) (FR)',
                    'VOD - NETFLIX [EN]',
                    2
                ),
                row('AR - Flunked (2026) (FR)', 'VOD - ARABIC [AR]', 3),
                row('EN - Flunked (MULTI) (2026)', 'VOD - NETFLIX [EN]', 2),
            ],
            {}
        );
        // The copy in English (MULTI) may carry the French dub: read too,
        // after the first three steps.
        expect(list.map((c) => `${c.step}:${c.title}`)).toEqual([
            '1:AR - Flunked (2026) (FR)',
            '4:EN - Flunked (MULTI) (2026)',
        ]);
    });

    it('reads no copy of a title heard in French under its name', () => {
        const heardCopy = row('AR - Flunked (2026)', 'VOD - ARABIC [AR]', 3);
        const other = row('EN - Flunked (2026)', 'VOD - NETFLIX [EN]', 2);
        const heard: Record<string, HeardFrenchEntry> = {
            [`movie:${heardCopy.xtreamId}`]: {
                f: true,
                v: 'french',
                n: heardCopy.title,
                t: NOW - 1,
            },
        };
        expect(chooseCandidates('p', [heardCopy, other], heard)).toEqual([]);
    });

    it('samples five titles spread over a category, all of it once one is French', () => {
        const dutch = Array.from({ length: 20 }, (_, i) =>
            row(
                `NL - Film ${i}`,
                'VOD - DOCUMENTAIRE [NL]',
                7,
                'movie',
                100 + i
            )
        );
        const sample = chooseCandidates('p', dutch, {});
        const third = sample.filter((c) => c.step === 3);
        expect(third.map((c) => c.xtreamId)).toEqual([100, 104, 108, 112, 116]);
        expect(third).toHaveLength(FRENCH_AUDIO_SAMPLE_SIZE);
        // C290 b: then every other title, the newest first, read once.
        expect(sample.slice(0, 5)).toEqual(third);
        expect(sample.slice(5).map((c) => `${c.step}:${c.xtreamId}`)).toEqual(
            [119, 118, 117, 115, 114, 113, 111, 110, 109, 107, 106, 105, 103]
                .concat([102, 101])
                .map((id) => `4:${id}`)
        );

        const heard: Record<string, HeardFrenchEntry> = {
            'movie:104': { f: true, v: 'french', n: 'NL - Film 4', t: NOW - 1 },
        };
        const all = chooseCandidates('p', dutch, heard);
        // Every title of the category but the one already heard.
        expect(all).toHaveLength(19);
        expect(all.every((c) => c.step === 3)).toBe(true);
    });

    // S1-13 (25 Nov 2026 at 21:13): a copy written « heard » for a word of its
    // title (« French Kiss ») no longer stands for its twins, nor is named.
    it('weighs a kept verdict again: a title word of « French » hides no twin', () => {
        const kissDe = row('DE - French Kiss (1995)', 'VOD - DEUTSCH [DE]', 8);
        const kissAr = row('AR - French Kiss (1995)', 'VOD - ARABIC [AR]', 9);
        const heard: Record<string, HeardFrenchEntry> = {
            [`movie:${kissAr.xtreamId}`]: {
                f: true,
                v: 'unknown',
                n: kissAr.title,
                t: NOW - 1,
            },
        };
        expect(keys(chooseCandidates('p', [kissDe, kissAr], heard))).toEqual([
            `3:movie:${kissDe.xtreamId}`,
        ]);
    });

    // 3R-ECOUTE-NEUFS-RENOMMES (Hugo, 5 Dec 2026 at 13:10: « quand c'est lu,
    // c'est lu. À part si le titre a changé […] lire que les [neufs] »).
    it('reads a title once: again only a renamed one, and the new ones', () => {
        const a = row('NL - A', 'VOD - DOCUMENTAIRE [NL]', 7);
        const b = row('NL - B (2026)', 'VOD - DOCUMENTAIRE [NL]', 7);
        const c = row('NL - C', 'VOD - DOCUMENTAIRE [NL]', 7);
        const d = row('NL - D', 'VOD - DOCUMENTAIRE [NL]', 7);
        const e = row('NL - E (2025)', 'VOD - DOCUMENTAIRE [NL]', 7);
        const year = 365 * 24 * 60 * 60 * 1000;
        const heard: Record<string, HeardFrenchEntry> = {
            [`movie:${a.xtreamId}`]: {
                f: false,
                v: 'other',
                n: 'NL - A',
                t: NOW - year,
            },
            [`movie:${b.xtreamId}`]: {
                f: false,
                v: 'other',
                n: 'NL - B',
                t: NOW - 1,
            },
            // Its sheet named no language, a year ago: read already.
            [`movie:${c.xtreamId}`]: {
                f: false,
                v: 'unknown',
                n: 'NL - C',
                t: NOW - year,
            },
            // The same, then renamed: read again.
            [`movie:${e.xtreamId}`]: {
                f: false,
                v: 'unknown',
                n: 'NL - E',
                t: NOW - year,
            },
        };
        // d has no verdict: new, read.
        expect(
            chooseCandidates('p', [a, b, c, d, e], heard).map((x) => x.title)
        ).toEqual(['NL - B (2026)', 'NL - D', 'NL - E (2025)']);
    });

    // Hugo, 20 Dec 2026 at 01:55: « voir tous les films et séries qu'il y a
    // dans mon compte […] ils ont un audio français ».
    it('reads the silent films of before once more, after all the new ones, so many by pass', () => {
        const category = 'VOD - DOCUMENTAIRE [NL]';
        const t = NOW - 1;
        const heard: Record<string, HeardFrenchEntry> = {};
        const silent = (title: string, type: 'movie' | 'series' = 'movie') => {
            const added = row(title, category, 1, type);
            heard[`${type}:${added.xtreamId}`] = {
                f: false,
                v: 'unknown',
                n: title,
                t,
            };
            return added;
        };
        const older = silent('NL - Older (2001)');
        const copy = silent('AR - Older (2001)');
        const series = silent('NL - Saga', 'series');
        const twin = silent('NL - Les Choristes (2004)');
        const since = silent('NL - Since (2002)');
        heard[`movie:${since.xtreamId}`] = {
            ...heard[`movie:${since.xtreamId}`],
            t: NOW,
        };
        const french = row('FR - Les Choristes (2004)', 'VOD - FILMS [FR]', 2);
        const fresh = row('NL - Fresh (2026)', category, 1);

        const list = chooseCandidates(
            'p',
            [older, copy, series, twin, since, french, fresh],
            heard,
            NOW
        );

        // Each copy: one of them may hold the French track. Neither the
        // series (no country in their sheets), nor the one shown in French.
        expect(keys(list)).toEqual([
            `3:movie:${fresh.xtreamId}`,
            `5:movie:${copy.xtreamId}`,
            `5:movie:${older.xtreamId}`,
        ]);

        const many = Array.from(
            { length: SPOKEN_LANGUAGES_PER_PASS + 5 },
            (_, index) => silent(`NL - Film ${index}`)
        );
        const pass = chooseCandidates('p', many, heard, NOW);
        expect(pass).toHaveLength(SPOKEN_LANGUAGES_PER_PASS);
        expect(pass[0].xtreamId).toBe(many[many.length - 1].xtreamId);
    });

    it('leaves a category Hugo showed by hand alone (C40 B): it is shown', () => {
        const key = xtreamCategoryLanguageExceptionsKey('p');
        noteLanguageExceptionsWrite(
            key,
            serializeXtreamCategoryLanguageExceptions([
                { categoryType: 'movies', xtreamId: 7 },
            ])
        );
        try {
            const dutch = row(
                'NL - Ghosts (1997)',
                'VOD - DOCUMENTAIRE [NL]',
                7
            );
            const other = row(
                'NL - Ghosts (1997)',
                'VOD - DOCUMENTAIRE [NL]',
                8
            );
            // Its title is shown there: the same title elsewhere is its twin.
            expect(chooseCandidates('p', [dutch, other], {})).toEqual([]);
            expect(chooseCandidates('q', [dutch], {})).toHaveLength(1);
        } finally {
            noteLanguageExceptionsWrite(key, '');
        }
    });

    it('leaves the live channels and the shown titles alone', () => {
        const list = chooseCandidates(
            'p',
            [
                {
                    ...row('NL - Kanaal', 'NL | NEWS', 9),
                    type: 'live' as const,
                },
                row('Amélie', 'VOD - FILMS [FR]', 5),
                row('FR - Heat (1995)', 'VOD - FILMS [FR]', 5),
            ],
            {}
        );
        expect(list).toEqual([]);
    });
});
