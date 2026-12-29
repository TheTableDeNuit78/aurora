import {
    channelCountryKey,
    channelNameShown,
    channelsToldApartByCountry,
    channelTagShown,
    channelTrailingCountry,
    createCountryComparison,
} from './trailing-country.util';

// The old Aurora's D798 (`src/shared/langue.ts:542-628`): the country at the
// end of a name, written only where it tells two channels apart.
describe('the country at the end of a channel name', () => {
    it('finds a country code at the end, a year after it at most', () => {
        expect(channelTrailingCountry('TF1 (BE)')).toEqual({
            before: 'TF1',
            after: '',
            code: 'BE',
        });
        expect(channelTrailingCountry('Love Island (US) (2019)')).toEqual({
            before: 'Love Island',
            after: ' (2019)',
            code: 'US',
        });
        // In the middle, lower case, no space before, a bare name: none.
        expect(channelTrailingCountry('TF1 (BE) HD')).toBeNull();
        expect(channelTrailingCountry('TF1 (be)')).toBeNull();
        expect(channelTrailingCountry('TF1(BE)')).toBeNull();
        expect(channelTrailingCountry('TF1')).toBeNull();
    });

    it('leaves the brackets that name no country', () => {
        // « (TV) », the audio description, Europe, and a code Unicode does
        // not know.
        for (const name of [
            'ARTE (TV)',
            'Canal+ (AD)',
            'Euronews (EU)',
            'X (QQ)',
        ]) {
            expect(channelTrailingCountry(name)).toBeNull();
        }
    });

    it('keys a name by its tag and its folded words, its country apart', () => {
        expect(channelCountryKey('FR', 'Télé  Matin (BE)')).toEqual({
            key: 'FR|tele matin',
            code: 'BE',
        });
        expect(channelCountryKey('fr', 'TELE MATIN')).toEqual({
            key: 'FR|tele matin',
            code: '',
        });
        expect(channelCountryKey(null, 'TF1 (FR)').key).toBe('|tf1');
    });

    // The fold skips its replace when no space would change (21 Nov 2026:
    // 58-64 ms → 37-42 ms on 50 000 names, measured): every space that
    // folds still does — a tab, a no-break space, two in a row, an end.
    it('folds every space that tells nothing, the plain names as they are', () => {
        const key = (name: string) => channelCountryKey('FR', name).key;
        expect(key('Tele Matin')).toBe('FR|tele matin');
        for (const name of [
            'Tele\tMatin',
            'Tele Matin',
            'Tele  Matin',
            ' Tele Matin',
            'Tele Matin ',
            'Télé Matin',
        ]) {
            expect(key(name)).toBe('FR|tele matin');
        }
        expect(channelCountryKey(null, '\tTélé Matin  (BE) ')).toEqual({
            key: '|tele matin',
            code: 'BE',
        });
    });

    // D820, the old Aurora's `titreSansPays` (langue.ts:546-550, 615-624).
    it('writes Quebec out at the end, account or not, and only there', () => {
        const countries = { apart: new Set<string>(), language: 'fr' };
        for (const given of [countries, null]) {
            const shown = (prefix: string | null, name: string) =>
                channelNameShown(prefix, name, given);
            expect(shown('FR', 'TVA QC')).toBe('TVA (Québec)');
            expect(shown(null, 'Noovo (QC)')).toBe('Noovo (Québec)');
            expect(shown('FR', 'Télé-Québec [ QC ]')).toBe(
                'Télé-Québec (Québec)'
            );
            expect(shown('FR', 'Les Boys VFQ (1997)')).toBe(
                'Les Boys (Québec) (1997)'
            );
            // Its tag already says it: nothing more.
            expect(shown('CAFR', 'Les Boys VFQ (1997)')).toBe(
                'Les Boys (1997)'
            );
            expect(shown('qc', 'TVA QC')).toBe('TVA');
            // Elsewhere, in small letters, or glued: as written.
            for (const name of [
                'QC Live',
                'TVA QC HD',
                'Disney qc',
                'TVAQC',
                'Les Boys VFQ 4K',
            ]) {
                expect(shown('FR', name)).toBe(name);
            }
        }
        expect(channelNameShown('CAFR-[4K]', 'Noovo QC', null)).toBe('Noovo');
        // Not a country: it never tells two names apart.
        expect(channelCountryKey('FR', 'TVA (QC)')).toEqual({
            key: 'FR|tva (qc)',
            code: '',
        });
    });

    // D820, the old `libelleDePrefixe` (text.ts:239-252).
    it('frames a Quebec tag as « Québec », the others as written', () => {
        expect(channelTagShown('CAFR')).toBe('Québec');
        expect(channelTagShown('QC')).toBe('Québec');
        expect(channelTagShown('qc')).toBe('Québec');
        expect(channelTagShown('QUEBEC')).toBe('Québec');
        expect(channelTagShown('CAFR-[4K]')).toBe('Québec-[4K]');
        for (const tag of ['FR', 'CA', 'CAF', 'QCX', '4K-DE', 'EN']) {
            expect(channelTagShown(tag)).toBe(tag);
        }
    });

    // Each country's name is asked once per language (the same speed-up):
    // the language still decides it, whichever came first.
    it('writes a country in the language asked, again and again', () => {
        const shown = (language: string) =>
            channelNameShown('FR', 'TF1 (BE)', {
                apart: new Set(['FR|tf1']),
                language,
            });
        expect(shown('fr')).toBe('TF1 (Belgique)');
        expect(shown('en')).toBe('TF1 (Belgium)');
        expect(shown('fr')).toBe('TF1 (Belgique)');
        expect(shown('de')).toBe('TF1 (Belgien)');
    });

    it('tells which names their country sets apart in the account', () => {
        const names = [
            // Two countries for one name.
            { prefix: 'FR', name: 'TF1 (FR)' },
            { prefix: 'FR', name: 'TF1 (BE)' },
            // A country and none.
            { prefix: null, name: 'M6' },
            { prefix: null, name: 'M6 (BE)' },
            // One name, the same country twice (HD and SD): nothing to tell.
            { prefix: 'FR', name: 'Gulli (FR)' },
            { prefix: 'FR', name: 'GULLI (FR)' },
            // Another tag is another name already.
            { prefix: 'FR', name: 'Arte (FR)' },
            { prefix: 'DE', name: 'Arte (DE)' },
            // Accents and case fold, the first word included.
            { prefix: 'FR', name: 'Télé Matin (BE)' },
            { prefix: 'FR', name: 'TELE  MATIN' },
            // « ^ » folds away as an accent (the old D810).
            { prefix: null, name: 'ca^nal (CH)' },
            { prefix: null, name: 'canal' },
            // No country, and no namesake with one.
            { prefix: 'FR', name: 'W9' },
            { prefix: null, name: 'Canal Plus' },
        ];
        const apart = (some: typeof names) =>
            [...channelsToldApartByCountry(some)].sort();
        expect(apart(names)).toEqual([
            'FR|tele matin',
            'FR|tf1',
            '|canal',
            '|m6',
        ]);

        // The few that count, picked over the whole account: they alone say
        // the same of any part of it (a category hidden, a line per channel).
        const comparison = createCountryComparison();
        for (const entry of names) comparison.add(entry);
        const few = new Set(comparison.compared());
        expect(names.filter((entry) => !few.has(entry))).toEqual(
            names.slice(-2)
        );
        for (const one of names) {
            for (const other of names) {
                const two = names.filter((x) => x === one || x === other);
                const rest = names.filter((x) => x !== one && x !== other);
                for (const part of [two, rest]) {
                    expect(apart(part.filter((x) => few.has(x)))).toEqual(
                        apart(part)
                    );
                }
            }
        }
    });

    it('writes the country in full where it tells, and drops it elsewhere', () => {
        const countries = {
            apart: new Set(['FR|tf1', '|m6']),
            language: 'fr',
        };
        expect(channelNameShown('FR', 'TF1 (BE)', countries)).toBe(
            'TF1 (Belgique)'
        );
        expect(channelNameShown(null, 'M6 (BE)', countries)).toBe(
            'M6 (Belgique)'
        );
        expect(channelNameShown('FR', 'Gulli (FR)', countries)).toBe('Gulli');
        expect(
            channelNameShown('FR', 'Love Island (US) (2019)', countries)
        ).toBe('Love Island (2019)');
        // Without a country, unchanged.
        expect(channelNameShown(null, 'M6', countries)).toBe('M6');
        // In the app's language.
        expect(
            channelNameShown('FR', 'TF1 (BE)', { ...countries, language: 'en' })
        ).toBe('TF1 (Belgium)');
        // No account to compare with: the provider's name, whole.
        expect(channelNameShown('FR', 'Gulli (FR)', null)).toBe('Gulli (FR)');
    });

    it('reads an account of 21 000 channels at once', () => {
        // Hugo's account: 20 979 channels (`notes/ecrans-ancien/direct.md`).
        // Every 100 channels, one name twice: « (BE) », then « (CH) ».
        const names = Array.from({ length: 21_000 }, (_, index) => ({
            prefix: index % 50 === 0 || index % 3 ? 'FR' : null,
            name:
                index % 50 === 0
                    ? `Chaîne ${Math.floor(index / 100)} (${index % 100 ? 'CH' : 'BE'})`
                    : `Chaîne ${index} HD`,
        }));
        const started = performance.now();
        const apart = channelsToldApartByCountry(names);
        const elapsed = performance.now() - started;
        expect(apart.size).toBe(210);
        // Measured, not a budget to fill: printed for the notes.
        console.info(
            `[trailing-country] 21 000 names: ${elapsed.toFixed(1)} ms`
        );
        expect(elapsed).toBeLessThan(500);
    });

    // D798's speed (`12379e8db`, 37-42 ms instead of 58-64 on 50 000 names)
    // and its lock (Hugo, 27 Nov 2026 at 00:32: « mettre un verrou pour pas
    // que la lenteur redépasse »): what made it fast, counted, not timed.
    describe('what keeps it fast', () => {
        const displayNames = (
            Intl as unknown as {
                DisplayNames: {
                    prototype: { of(code: string): string | undefined };
                };
            }
        ).DisplayNames.prototype;

        it('asks a country its name once per language, however many names end with it', () => {
            const of = jest.spyOn(displayNames, 'of');
            let shown: string[];
            let asked: number;
            try {
                shown = Array.from({ length: 50 }, () =>
                    channelNameShown('FR', 'RSI (CH)', {
                        apart: new Set(['FR|rsi']),
                        language: 'it',
                    })
                );
                asked = of.mock.calls.filter(([code]) => code === 'CH').length;
            } finally {
                of.mockRestore();
            }
            expect(new Set(shown).size).toBe(1);
            expect(shown[0]).not.toBe('RSI (CH)');
            // Once in Italian, once in English at most (another test may have
            // asked it already); without the cache, 150 times.
            expect(asked).toBeGreaterThan(0);
            expect(asked).toBeLessThanOrEqual(2);
        });

        it('folds no space of a name that has none to fold', () => {
            const replace = jest.spyOn(String.prototype, 'replace');
            const spaceFolds = () =>
                replace.mock.calls.filter(
                    ([pattern]) =>
                        pattern instanceof RegExp && pattern.source === '\\s+'
                ).length;
            let plain: number;
            let doubled: number;
            let apart: ReadonlySet<string>;
            try {
                apart = channelsToldApartByCountry([
                    { prefix: 'FR', name: 'TF1 (FR)' },
                    { prefix: 'FR', name: 'TF1 (BE)' },
                    { prefix: 'FR', name: 'Télé Matin (CH)' },
                    { prefix: 'FR', name: 'Télé Matin' },
                    { prefix: 'FR', name: 'M6 HD' },
                ]);
                plain = spaceFolds();
                // The spy sees a fold where one is due: two spaces in a row.
                channelCountryKey('FR', 'Télé  Matin (CH)');
                doubled = spaceFolds() - plain;
            } finally {
                replace.mockRestore();
            }
            expect([...apart].sort()).toEqual(['FR|tele matin', 'FR|tf1']);
            expect(plain).toBe(0);
            expect(doubled).toBe(1);
        });
    });
});
