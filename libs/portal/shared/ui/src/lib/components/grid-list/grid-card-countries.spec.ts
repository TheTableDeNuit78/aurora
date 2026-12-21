import { signal } from '@angular/core';
import { gridCardLabels } from './grid-card-labels';
import { createGridCardCountries } from './grid-card-countries';

const ACCOUNT = [
    { title: 'FR - Love Island (US) (2019)' },
    { title: 'FR - Love Island (GB) (2019)' },
    { title: 'FR - Wild Cards (CA) (2024)' },
    { name: 'FR - Shameless (US)' },
    { name: 'FR - Shameless' },
    { name: 'FR - Ghosts (GB)' },
];

describe('createGridCardCountries (D798 on the old cards)', () => {
    it('gives the account’s set and the language to the old cards', () => {
        const countries = createGridCardCountries(
            signal(ACCOUNT),
            signal('fr'),
            signal(true)
        )();
        expect(countries?.language).toBe('fr');
        expect(countries?.apart.size).toBeGreaterThan(0);
    });

    it('reads nothing for other grids, or with no account to compare with', () => {
        expect(
            createGridCardCountries(
                signal(ACCOUNT),
                signal('fr'),
                signal(false)
            )()
        ).toBeNull();
        expect(
            createGridCardCountries(signal(null), signal('fr'), signal(true))()
        ).toBeNull();
    });

    it('keeps the set when only the language changes', () => {
        const language = signal('fr');
        const countries = createGridCardCountries(
            signal(ACCOUNT),
            language,
            signal(true)
        );
        const before = countries();
        language.set('en');
        const after = countries();
        expect(after?.language).toBe('en');
        expect(after?.apart).toBe(before?.apart);
        expect(after).not.toBe(before);
    });

    it('reads a new list when the account changes', () => {
        const scope = signal<readonly object[] | null>(ACCOUNT);
        const countries = createGridCardCountries(
            scope,
            signal('fr'),
            signal(true)
        );
        const before = countries();
        scope.set([...ACCOUNT]);
        expect(countries()?.apart).not.toBe(before?.apart);
    });
});

describe('gridCardLabels with the account (D798)', () => {
    const name = (
        title: string,
        scope: readonly object[] | null,
        language = 'fr'
    ) =>
        gridCardLabels(
            {},
            title,
            Date.now(),
            createGridCardCountries(
                signal(scope),
                signal(language),
                signal(true)
            )()
        ).name;

    it('writes the country in full where it tells two titles apart, in the app’s language', () => {
        expect(name('FR - Love Island (US) (2019)', ACCOUNT)).toBe(
            'Love Island (États-Unis) (2019)'
        );
        expect(name('FR - Love Island (GB) (2019)', ACCOUNT)).toBe(
            'Love Island (Royaume-Uni) (2019)'
        );
        expect(name('FR - Love Island (GB) (2019)', ACCOUNT, 'en')).toBe(
            'Love Island (United Kingdom) (2019)'
        );
        expect(name('FR - Shameless (US)', ACCOUNT)).toBe(
            'Shameless (États-Unis)'
        );
    });

    it('drops it where nothing else bears the name', () => {
        expect(name('FR - Wild Cards (CA) (2024)', ACCOUNT)).toBe(
            'Wild Cards (2024)'
        );
        expect(name('FR - Ghosts (GB)', ACCOUNT)).toBe('Ghosts');
        expect(name('FR - Shameless', ACCOUNT)).toBe('Shameless');
    });

    it('drops every country while the account is not read yet, as the old app', () => {
        expect(name('FR - Love Island (US) (2019)', [])).toBe(
            'Love Island (2019)'
        );
    });

    it('keeps the name as written with no account to compare with', () => {
        expect(name('FR - Love Island (US) (2019)', null)).toBe(
            'Love Island (US) (2019)'
        );
    });
});
