import {
    buildCompoundLikePatterns,
    buildContentTitleFtsTokenMatchQuery,
    buildLabelHeadGlobPatterns,
    buildLikePatterns,
    buildLabelledTitleFtsMatchQuery,
    buildLabelledTitleLikePatterns,
    getSearchWordPlans,
    getSqlSearchTokenGroups,
    isShortSearchTokenGroup,
    normalizeSearchMatchText,
    scoreSearchTextMatch,
} from './content-search.util';

describe('content-search.util', () => {
    describe('getSearchWordPlans', () => {
        it('keeps each word with its own token groups and compound flag', () => {
            expect(getSearchWordPlans('A&E HD')).toEqual([
                { compound: 'A&E', tokenGroups: [['a'], ['e']] },
                { compound: null, tokenGroups: [['hd']] },
            ]);
        });

        it('skips punctuation-only words', () => {
            expect(getSearchWordPlans('Tom & Jerry')).toEqual([
                { compound: null, tokenGroups: [['tom']] },
                { compound: null, tokenGroups: [['jerry']] },
            ]);
        });
    });

    describe('buildCompoundLikePatterns', () => {
        it('builds case-variant contains patterns around the intact word', () => {
            const patterns = buildCompoundLikePatterns('A&E');

            expect(patterns).toContain('%a&e%');
            expect(patterns).toContain('%A&E%');
            expect(
                patterns.every(
                    (pattern) =>
                        pattern.startsWith('%') && pattern.endsWith('%')
                )
            ).toBe(true);
        });

        it('escapes LIKE wildcards inside the compound word', () => {
            expect(buildCompoundLikePatterns('a_b')).toContain('%a\\_b%');
        });
    });

    describe('Turkish case folding (issue #609)', () => {
        // Upper and lower case forms of the same query must build the same
        // search and match the same titles. The folding is locale-invariant,
        // so these hold under a Turkish OS locale too, where toLocaleLowerCase
        // would otherwise send "İ" and "I" to different letters.
        const pairs: ReadonlyArray<readonly [string, string]> = [
            ['İnş', 'inş'],
            ['Ünlü', 'ünlü'],
            ['Çan', 'çan'],
            ['Şan', 'şan'],
        ];

        it.each(pairs)(
            'builds the same search for %s and %s',
            (upper, lower) => {
                const [upperGroup] = getSqlSearchTokenGroups(upper);
                const [lowerGroup] = getSqlSearchTokenGroups(lower);

                expect(getSqlSearchTokenGroups(upper)).toEqual(
                    getSqlSearchTokenGroups(lower)
                );
                expect(buildContentTitleFtsTokenMatchQuery(upperGroup)).toBe(
                    buildContentTitleFtsTokenMatchQuery(lowerGroup)
                );
                expect(isShortSearchTokenGroup(upperGroup)).toBe(
                    isShortSearchTokenGroup(lowerGroup)
                );
            }
        );

        it('keeps the dotted capital I as one word, not "i" + "nş"', () => {
            // The combining dot from lower-casing "İ" must not split the word,
            // which used to flip it onto the short-token, title-start arm.
            expect(getSqlSearchTokenGroups('İnş')).toEqual([['inş', 'ins']]);
            expect(
                isShortSearchTokenGroup(getSqlSearchTokenGroups('İnş')[0])
            ).toBe(false);
        });

        it('scores the same title for the upper and lower case query', () => {
            const upper = scoreSearchTextMatch('İnşaat', 'İnş');
            const lower = scoreSearchTextMatch('İnşaat', 'inş');

            expect(lower).not.toBeNull();
            expect(lower).toBe(upper);
        });

        it('spells the dotted capital İ forms in LIKE patterns', () => {
            // SQLite LIKE folds only ASCII, and the locale-invariant
            // toUpperCase() turns "inş" into "INŞ", which never matches a
            // stored "İnşaat". The Turkish forms are added with an explicit
            // 'tr' locale so they do not depend on the OS.
            expect(buildLikePatterns('inş')).toEqual(
                expect.arrayContaining(['%İNŞ%', '%İnş%', '%INŞ%', '%inş%'])
            );
            expect(buildLikePatterns('İnş', 'prefix')).toEqual(
                expect.arrayContaining(['İnş%', 'İNŞ%', 'inş%'])
            );
            expect(buildLikePatterns('iş', 'prefix')).toEqual(
                expect.arrayContaining(['İş%', 'İŞ%', 'iş%', 'IŞ%'])
            );
            expect(buildCompoundLikePatterns('iş-tv')).toEqual(
                expect.arrayContaining(['%İş-tv%', '%İŞ-TV%'])
            );
        });

        it('adds no Turkish forms to values without an i', () => {
            expect(buildLikePatterns('çan')).toEqual([
                '%çan%',
                '%ÇAN%',
                '%Çan%',
                '%can%',
                '%CAN%',
                '%Can%',
            ]);
            expect(buildLikePatterns('ма', 'prefix')).toEqual([
                'ма%',
                'МА%',
                'Ма%',
            ]);
        });
    });

    describe('scoreSearchTextMatch', () => {
        it('matches compound words anywhere in the title (issue #1161)', () => {
            expect(scoreSearchTextMatch('Best of A&E', 'A&E')).toBe(40);
            expect(scoreSearchTextMatch('Best of A&E HD', 'A&E HD')).toBe(40);
            expect(scoreSearchTextMatch('(US) A&E', 'A&E')).toBe(40);
            // Behind a language label, the name the cards show is the term
            // itself: an exact match (0), no longer "contains" (40) — window 5,
            // 22 Nov 2026, so that a labelled title ranks by its name.
            expect(scoreSearchTextMatch('US: A&E', 'A&E')).toBe(0);
            expect(scoreSearchTextMatch('US | A&E HD', 'A&E HD')).toBe(0);
        });

        it('keeps exact and prefix compound matches ranked above mid-title ones', () => {
            expect(scoreSearchTextMatch('A&E', 'A&E')).toBe(0);
            expect(scoreSearchTextMatch('A&E HD', 'A&E')).toBe(10);
        });

        it('does not match the phrase across word boundaries', () => {
            expect(scoreSearchTextMatch('Casa e Villa', 'A&E')).toBeNull();
            expect(scoreSearchTextMatch('Bravo Espana', 'A&E')).toBeNull();
        });

        it('requires every extra token, not just the compound word', () => {
            expect(scoreSearchTextMatch('US: A&E', 'A&E HD')).toBeNull();
        });

        it('keeps single short tokens anchored to the title start', () => {
            expect(scoreSearchTextMatch('TV Sport News', 'tv')).toBe(10);
            expect(scoreSearchTextMatch('Test TV', 'tv')).toBeNull();
        });

        // 3R-RECHERCHE-PC-OE-I-SANS-POINT-F5 (window 5, 12 Dec 2026): the
        // index found these titles, and the ranking, which kept their letters,
        // threw them away — « coeur » showed « Coeur de pirate » only.
        it('ranks a title found through a letter no accent comes off, typed either way', () => {
            expect(scoreSearchTextMatch('Le Cœur des hommes', 'coeur')).toBe(
                20
            );
            expect(scoreSearchTextMatch('Coeur de pirate', 'cœur')).toBe(20);
            expect(scoreSearchTextMatch('Le Cœur des hommes', 'CŒUR')).toBe(20);
            expect(
                scoreSearchTextMatch(
                    'UEFA | Białystok vs Lillestrøm',
                    'bialystok'
                )
            ).toBe(20);
            expect(
                scoreSearchTextMatch(
                    'UEFA | Białystok vs Lillestrøm',
                    'lillestrom'
                )
            ).toBe(20);
            expect(
                scoreSearchTextMatch('Mia und der weiße Löwe', 'weisse')
            ).toBe(20);
            expect(scoreSearchTextMatch('PL - Łowcy skarbów', 'lowcy')).toBe(
                20
            );
            expect(scoreSearchTextMatch('Kafalar Karışık', 'karisik')).toBe(20);
            expect(scoreSearchTextMatch('ΟΔΥΣΣΕΑΣ', 'ΟΔΥΣ')).toBe(20);
            expect(
                scoreSearchTextMatch('Le Cœur des hommes', 'coeurs')
            ).toBeNull();
        });

        it('reads a word with those letters folded, as the index does', () => {
            expect(normalizeSearchMatchText('Le CŒUR — Białystok')).toBe(
                'le coeur bialystok'
            );
            expect(normalizeSearchMatchText('Coeur de pirate')).toBe(
                'coeur de pirate'
            );
        });
    });

    // Window 5, 22 Nov 2026: 132 322 of the 153 344 titles of a real catalogue
    // start with a language label ("FR - "), so a short first word anchored
    // to the title start missed "FR - Up (2009)" and "FR - La Bataille de
    // Gaulle (2026)" (Ctrl+F found nothing).
    describe('short first word after a language label', () => {
        it('matches the start of the name the label is written before', () => {
            expect(scoreSearchTextMatch('FR - Up (2009)', 'up')).toBe(10);
            expect(scoreSearchTextMatch('FR: M6 HD', 'M6')).toBe(10);
            expect(scoreSearchTextMatch('FR -Up', 'Up')).toBe(0);
            expect(scoreSearchTextMatch('FR - Ça (2017)', 'ça')).toBe(10);
        });

        it('stays anchored to the start of the name', () => {
            expect(scoreSearchTextMatch('Pop-Up Shop', 'up')).toBeNull();
            expect(
                scoreSearchTextMatch('FR - La Haine (1995)', 'ha')
            ).toBeNull();
            expect(scoreSearchTextMatch('FR - Test TV', 'tv')).toBeNull();
        });

        it('scores a labelled title by the better of the title and the name', () => {
            // The name the cards show, without its label, is the exact term.
            expect(scoreSearchTextMatch('US: A&E', 'A&E')).toBe(0);
            // No label: the title score, as before.
            expect(scoreSearchTextMatch('TV Sport News', 'tv')).toBe(10);
            expect(
                scoreSearchTextMatch(
                    'Get Gotti : Le parrain doit tomber',
                    'Le Parrain'
                )
            ).toBe(40);
        });

        it('ranks a name starting with the term above a title that only contains it', () => {
            // Both titles contain "le parrain" (40); only the first name
            // starts with it — before, they tied and the alphabet put
            // "Get Gotti" first (seen in the exe, window 5, 22 Nov 2026).
            expect(
                scoreSearchTextMatch('FR - Le Parrain (1972)', 'Le Parrain')
            ).toBe(10);
            expect(
                scoreSearchTextMatch(
                    'FR - Get Gotti : Le parrain doit tomber (2023) (US)',
                    'Le Parrain'
                )
            ).toBe(40);
            // A long first word too: every word starts a title word (30),
            // the name starts with the phrase (10).
            expect(
                scoreSearchTextMatch(
                    'FR - Bataille de Gaulle (2020)',
                    'Bataille de Gaulle'
                )
            ).toBe(10);
            expect(
                scoreSearchTextMatch(
                    'De Gaulle 1940, premières batailles (2020)',
                    'Bataille de Gaulle'
                )
            ).toBe(30);
        });

        it('keeps a title the whole title misses out when the first word is long', () => {
            expect(
                scoreSearchTextMatch('FR - Le Parrain (1972)', 'Gotti')
            ).toBeNull();
        });

        it('looks the word up right after each label separator in the trigram index', () => {
            expect(buildLabelledTitleFtsMatchQuery('Up')).toBe(
                '("- up" OR ": up" OR "| up" OR "  up" OR "-up")'
            );
            // One letter: "-m" is shorter than a trigram and is dropped.
            expect(buildLabelledTitleFtsMatchQuery('M')).toBe(
                '("- m" OR ": m" OR "| m" OR "  m")'
            );
            expect(
                buildLabelledTitleFtsMatchQuery('La Bataille de Gaulle')
            ).toBe(
                '("- la" OR ": la" OR "| la" OR "  la" OR "-la") AND "bataille" AND "gaulle"'
            );
        });

        it('leaves long first words and compound first words to their own arms', () => {
            expect(buildLabelledTitleFtsMatchQuery('Bataille')).toBe('');
            expect(buildLabelledTitleFtsMatchQuery('A&E')).toBe('');
            expect(buildLabelledTitleFtsMatchQuery('A&E HD')).toBe('');
        });

        it('builds one contains pattern per separator, ASCII spelled once for LIKE', () => {
            expect(buildLabelledTitleLikePatterns('up')).toEqual([
                '%- up%',
                '%: up%',
                '%| up%',
                '%  up%',
                '%-up%',
            ]);
            expect(buildLabelledTitleLikePatterns('ça')).toEqual(
                expect.arrayContaining(['%- ça%', '%- Ça%', '%- ÇA%', '%- ca%'])
            );
        });

        it('names the label heads of two letters that are a label, and of nothing else', () => {
            // Idea 117. In capitals, which GLOB keeps: « It - Chapter 2 ».
            expect(buildLabelHeadGlobPatterns('fr')).toEqual([
                'FR -*',
                'FR- *',
                'FR: *',
                'FR : *',
                'FR|*',
                'FR |*',
                'FR  *',
            ]);
            expect(buildLabelHeadGlobPatterns('ît')).toContain('IT -*');
            for (const term of ['up', 'm6', 'tv', 'f', 'fra', 'fr tf1', '%*']) {
                expect([term, buildLabelHeadGlobPatterns(term)]).toEqual([
                    term,
                    [],
                ]);
            }
        });
    });
});
