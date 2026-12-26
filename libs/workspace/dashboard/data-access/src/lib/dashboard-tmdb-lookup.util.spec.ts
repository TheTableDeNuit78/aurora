import {
    tellTmdbTitleChoice,
    tmdbMatchTitleKey,
    type TmdbMatchChoice,
} from '@iptvnator/services';
import {
    askDashboardTmdb,
    buildDashboardTmdbAttempts,
    dashboardTmdbLookupKey,
    type DashboardTmdbLookupItem,
} from './dashboard-tmdb-lookup.util';

function xtreamItem(
    overrides: Partial<DashboardTmdbLookupItem> = {}
): DashboardTmdbLookupItem {
    return {
        title: 'Inside Out',
        type: 'movie',
        source: 'xtream',
        ...overrides,
    };
}

describe('buildDashboardTmdbAttempts', () => {
    describe('without stored identity', () => {
        it('falls back to the display title alone', () => {
            expect(buildDashboardTmdbAttempts(xtreamItem())).toEqual([
                {
                    mediaType: 'movie',
                    title: 'Inside Out',
                    originalTitle: undefined,
                    tmdbId: undefined,
                    year: null,
                },
            ]);
        });

        it('still reads a year out of the title', () => {
            const [attempt] = buildDashboardTmdbAttempts(
                xtreamItem({ title: 'Subedaar (2026)' })
            );

            expect(attempt.year).toBe(2026);
        });

        // S2-17: the year is the provider's release tag, never a word of the
        // name that no candidate's date admits.
        it.each([
            ['NF - Wonder Woman 1984 (Multi-Subs) (2020)', 2020],
            ['AR - Paris Police 1910 (2026) (FR)', 2026],
            ['FR - 1923', null],
            ['2001: A Space Odyssey', null],
        ])('reads « %s » under %s', (title, year) => {
            const [attempt] = buildDashboardTmdbAttempts(xtreamItem({ title }));

            expect(attempt.year).toBe(year);
        });
    });

    describe('with identity a detail view stored', () => {
        it('carries the provider year, the original title and the id', () => {
            const [attempt] = buildDashboardTmdbAttempts(
                xtreamItem({
                    tmdb_id: 150540,
                    release_year: 2015,
                    original_title: 'Inside Out',
                })
            );

            expect(attempt).toEqual({
                mediaType: 'movie',
                title: 'Inside Out',
                originalTitle: 'Inside Out',
                tmdbId: 150540,
                year: 2015,
            });
        });

        it('prefers the stored year over one found in the title', () => {
            // "2001: A Space Odyssey" is a 1968 film. Reading the year out of
            // the title makes every genuine copy fail the confidence gate, so
            // a stated provider year has to win.
            const [attempt] = buildDashboardTmdbAttempts(
                xtreamItem({
                    title: '2001: A Space Odyssey',
                    release_year: 1968,
                })
            );

            expect(attempt.year).toBe(1968);
        });

        it('keeps the title fallback when the provider stated no year', () => {
            // An absent column means the provider gave no date, NOT that the
            // year is unknowable — the title may still state one.
            const [attempt] = buildDashboardTmdbAttempts(
                xtreamItem({ title: 'Subedaar (2026)', tmdb_id: 1262547 })
            );

            expect(attempt.year).toBe(2026);
        });

        it.each([
            ['a zero id', { tmdb_id: 0 }],
            ['a negative id', { tmdb_id: -1 }],
            ['an implausible year', { release_year: 12 }],
            ['a blank original title', { original_title: '   ' }],
        ])('ignores %s', (_label, overrides) => {
            const [attempt] = buildDashboardTmdbAttempts(xtreamItem(overrides));

            expect(attempt.tmdbId).toBeUndefined();
            expect(attempt.year).toBeNull();
            expect(attempt.originalTitle).toBeUndefined();
        });

        it('does not add a tv retry for an xtream movie', () => {
            // The xtream catalog files movies and series apart, so 'movie' is
            // evidence rather than a default.
            expect(
                buildDashboardTmdbAttempts(xtreamItem({ tmdb_id: 150540 }))
            ).toHaveLength(1);
        });

        it('lets a stalker entry win over stored columns', () => {
            const attempts = buildDashboardTmdbAttempts({
                title: 'Ignored',
                type: 'movie',
                source: 'stalker',
                tmdb_id: 999,
                release_year: 1999,
                stalker_item: {
                    category_id: 'series',
                    info: { name: 'The Mandalorian', releasedate: '2019' },
                } as never,
            });

            expect(attempts[0]).toMatchObject({
                mediaType: 'tv',
                title: 'The Mandalorian',
                year: 2019,
            });
            expect(attempts[0].tmdbId).toBeUndefined();
        });
    });

    // DEFAUT-VITRINE-CHOIX-TMDB-F2: the showcase and « Recommandations pour
    // toi » kept the wrong film once he had put it right on its sheet.
    describe('with his own choice on the sheet', () => {
        const choose = (choice: TmdbMatchChoice | null) => {
            const key = tmdbMatchTitleKey('movie', 'Inside Out') as string;
            if (choice) localStorage.setItem(key, JSON.stringify(choice));
            else localStorage.removeItem(key);
            tellTmdbTitleChoice({
                mediaType: 'movie',
                title: 'Inside Out',
                choice,
            });
        };

        afterEach(() => choose(null));

        it('asks the chosen number alone, whatever the row says', () => {
            const unconfirmed = xtreamItem({ source: undefined });
            const known = xtreamItem({ tmdb_id: 150540 });
            const automatic = dashboardTmdbLookupKey(known);
            choose({ mode: 'manual', tmdbId: 150540, title: 'Vice-versa' });

            const attempts = [
                {
                    mediaType: 'movie',
                    title: 'Inside Out',
                    tmdbId: 150540,
                    year: null,
                    chosen: true,
                },
            ];
            expect(buildDashboardTmdbAttempts(unconfirmed)).toEqual(attempts);
            expect(buildDashboardTmdbAttempts(known)).toEqual(attempts);
            // The same number, but no longer checked: another lookup.
            expect(dashboardTmdbLookupKey(known)).not.toBe(automatic);
        });

        it('asks nothing for a title kept to the provider, until « Automatique »', () => {
            const row = xtreamItem({ tmdb_id: 150540 });
            const automatic = dashboardTmdbLookupKey(row);
            choose({ mode: 'provider' });

            expect(buildDashboardTmdbAttempts(row)).toEqual([]);
            expect(dashboardTmdbLookupKey(row)).not.toBe(automatic);
            // Neither another film nor the series of the same name.
            const others = [{ title: 'Heat' }, { type: 'series' as const }];
            for (const other of others) {
                expect(
                    buildDashboardTmdbAttempts(xtreamItem(other))
                ).toHaveLength(1);
            }

            choose(null);
            expect(dashboardTmdbLookupKey(row)).toBe(automatic);
        });

        it('takes the chosen number as it is, never checked by its title', async () => {
            const details = { id: 2, title: 'Vice-versa' };
            const enrichment = {
                enrichMovie: jest.fn(),
                enrichTv: jest.fn(),
                getDetailsForMatch: jest.fn().mockResolvedValue(details),
            };
            choose({ mode: 'manual', tmdbId: 2, title: 'Vice-versa' });
            const [attempt] = buildDashboardTmdbAttempts(xtreamItem());

            const page = await askDashboardTmdb(enrichment, attempt);
            expect(page).toBe(details);
            expect(enrichment.getDetailsForMatch).toHaveBeenCalledWith(
                'movie',
                2
            );
            expect(enrichment.enrichMovie).not.toHaveBeenCalled();
        });
    });

    describe('lookup identity', () => {
        it('changes once a detail view has stored identity', () => {
            // Callers memoize on this key, so a row that has since learned its
            // id must not keep serving the answer from its title-only lookup.
            expect(dashboardTmdbLookupKey(xtreamItem())).not.toEqual(
                dashboardTmdbLookupKey(
                    xtreamItem({ tmdb_id: 150540, release_year: 2015 })
                )
            );
        });

        it('is stable for the same stored identity', () => {
            const item = xtreamItem({
                tmdb_id: 150540,
                release_year: 2015,
                original_title: 'Inside Out',
            });

            expect(dashboardTmdbLookupKey(item)).toEqual(
                dashboardTmdbLookupKey({ ...item })
            );
        });
    });
});
