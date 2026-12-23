import { computed } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HEARD_FRENCH_PREFIX } from '@iptvnator/shared/interfaces';
import { announceContentLanguageChange } from './content-language-changes';
import { HeardFrenchTitles } from './heard-french-titles.service';

// C142 a (Hugo, 25 Nov 2026 at 16:15: « je ne veux pas cacher un film en
// fr »): the screens that hide a foreign title themselves keep one the
// listening heard in French, as the catalog does.
describe('HeardFrenchTitles', () => {
    const host = window as { electron?: unknown };
    let saved: unknown;
    let rows: Record<string, string | null>;
    let dbGetAppState: jest.Mock;

    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
    const row = (entries: Record<string, unknown>) => JSON.stringify(entries);

    beforeEach(() => {
        saved = host.electron;
        rows = {
            [`${HEARD_FRENCH_PREFIX}pl-1`]: row({
                // its sheet said a French track
                'movie:7': {
                    f: true,
                    v: 'french',
                    n: 'EN - Dune (2021)',
                    t: 1,
                },
                // its name says French, its sheet named no language
                'series:9': {
                    f: true,
                    v: 'unknown',
                    n: 'EN - Minimum Security (MULTI) (2026) (FR)',
                    t: 1,
                },
                // its sheet said another language
                'movie:8': { f: false, v: 'other', n: 'DE - Das Boot', t: 1 },
            }),
        };
        dbGetAppState = jest.fn(async (key: string) => rows[key] ?? null);
        host.electron = { dbGetAppState };
        TestBed.resetTestingModule();
    });

    afterEach(() => {
        host.electron = saved;
    });

    it('says yes for a title heard in French, under the title it was heard as', async () => {
        const heard = TestBed.inject(HeardFrenchTitles);
        expect(heard.has('pl-1', 'movie', 7, 'EN - Dune (2021)')).toBe(false);
        await flush();

        expect(heard.has('pl-1', 'movie', 7, 'EN - Dune (2021)')).toBe(true);
        expect(heard.has('pl-1', 'movie', '7', 'EN - Dune (2021)')).toBe(true);
        expect(
            heard.has(
                'pl-1',
                'series',
                9,
                'EN - Minimum Security (MULTI) (2026) (FR)'
            )
        ).toBe(true);
        // another language, a renamed title, another type, another account
        expect(heard.has('pl-1', 'movie', 8, 'DE - Das Boot')).toBe(false);
        expect(heard.has('pl-1', 'movie', 7, 'EN - Dune Part Two')).toBe(false);
        expect(heard.has('pl-1', 'series', 7, 'EN - Dune (2021)')).toBe(false);
        expect(heard.has('pl-1', 'live', 7, 'EN - Dune (2021)')).toBe(false);
        expect(heard.has('pl-2', 'movie', 7, 'EN - Dune (2021)')).toBe(false);
        await flush();
        // one read per account
        expect(dbGetAppState.mock.calls).toEqual([
            [`${HEARD_FRENCH_PREFIX}pl-1`],
            [`${HEARD_FRENCH_PREFIX}pl-2`],
        ]);
    });

    it('answers a computed on its own once read, and again after the listening changed', async () => {
        const heard = TestBed.inject(HeardFrenchTitles);
        const shown = computed(() =>
            heard.has('pl-1', 'movie', 5, 'EN - Heat (1995)')
        );
        expect(shown()).toBe(false);
        await flush();
        expect(shown()).toBe(false);

        rows[`${HEARD_FRENCH_PREFIX}pl-1`] = row({
            'movie:5': { f: true, v: 'french', n: 'EN - Heat (1995)', t: 2 },
        });
        announceContentLanguageChange();
        expect(shown()).toBe(false);
        await flush();
        expect(shown()).toBe(true);
        expect(dbGetAppState).toHaveBeenCalledTimes(2);
    });

    // Hugo, 3 Dec 2026 at 15:08: « tout est partie mais sauf "la comtesse de
    // monte cristo" […] je l'a vois pas sur mon tel » — the phone has no
    // listening, but its catalog is the PC's: a title the PC ranged under
    // « Aussi en français » was heard there, and shows on the phone too.
    it('says yes on the phone for a title the PC ranged under « Aussi en français »', () => {
        host.electron = undefined;
        const phone = TestBed.inject(HeardFrenchTitles);
        const countess = 'AR - The Countess of Monte Cristo (2026) (FR)';
        expect(
            phone.has('pc-account', 'series', 34927, countess, '2000000002')
        ).toBe(true);
        expect(
            phone.has('pc-account', 'series', 34927, countess, 2_000_000_002)
        ).toBe(true);
        expect(
            phone.has('pc-account', 'movie', 7, 'EN - Dune (2021)', 2000000001)
        ).toBe(true);
        // its own category, the other type's, no category, a live channel
        expect(phone.has('pc-account', 'series', 34927, countess, '1300')).toBe(
            false
        );
        expect(
            phone.has('pc-account', 'series', 34927, countess, '2000000001')
        ).toBe(false);
        expect(phone.has('pc-account', 'series', 34927, countess)).toBe(false);
        expect(
            phone.has('pc-account', 'live', 34927, countess, '2000000002')
        ).toBe(false);
    });

    // The mobile app, 4.7: no PC beside it; the row comes from Hugo's backup.
    it('reads the row the phone app keeps in the page; a plain web page has none', async () => {
        const phone = window as { AuroraPhone?: unknown };
        const key = `${HEARD_FRENCH_PREFIX}pl-1`;
        const heardAs = async (title: string) => {
            TestBed.resetTestingModule();
            const heard = TestBed.inject(HeardFrenchTitles);
            heard.has('pl-1', 'movie', 7, title);
            await flush();
            return heard.has('pl-1', 'movie', 7, title);
        };
        host.electron = undefined;
        localStorage.setItem(key, rows[key] ?? '');
        try {
            await expect(heardAs('EN - Dune (2021)')).resolves.toBe(false);
            phone.AuroraPhone = { tell: jest.fn() };
            await expect(heardAs('EN - Dune (2021)')).resolves.toBe(true);
            await expect(heardAs('EN - Dune Part Two')).resolves.toBe(false);
        } finally {
            delete phone.AuroraPhone;
            localStorage.removeItem(key);
        }
    });

    it('says no without the desktop bridge, and when its row cannot be read', async () => {
        host.electron = undefined;
        const web = TestBed.inject(HeardFrenchTitles);
        expect(web.has('pl-1', 'movie', 7, 'EN - Dune (2021)')).toBe(false);

        TestBed.resetTestingModule();
        host.electron = {
            dbGetAppState: jest.fn(async () => {
                throw new Error('worker gone');
            }),
        };
        const broken = TestBed.inject(HeardFrenchTitles);
        expect(broken.has('pl-1', 'movie', 7, 'EN - Dune (2021)')).toBe(false);
        await flush();
        expect(broken.has('pl-1', 'movie', 7, 'EN - Dune (2021)')).toBe(false);
        expect(dbGetAppState).not.toHaveBeenCalled();
    });
});
