import { formatWithIntl, normalizeDateLocale } from './date-format.util';

describe('date-format.util', () => {
    it('normalizes app locale aliases to Angular/Intl locale ids', () => {
        expect(normalizeDateLocale('ary')).toBe('ar-MA');
        expect(normalizeDateLocale('by')).toBe('be');
        expect(normalizeDateLocale('zhtw')).toBe('zh-Hant');
        expect(normalizeDateLocale('de')).toBe('de');
        expect(normalizeDateLocale()).toBe('en');
    });

    it.each([
        ['pt', 'pt-BR'],
        ['pt-BR', 'pt-BR'],
        [' PT_br ', 'pt-BR'],
        ['pt-PT', 'pt-PT'],
        ['pt_pt', 'pt-PT'],
    ])('normalizes Portuguese %s to %s', (input, expected) => {
        expect(normalizeDateLocale(input)).toBe(expected);
    });

    it('formats dates with cached Intl formatters', () => {
        expect(
            formatWithIntl('2026-04-05T12:30:00.000Z', {
                locale: 'de',
                timeZone: 'UTC',
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
            })
        ).toContain('12:30');
    });

    // 3R-INFOS-COMPTE-DATES-LANGUE-SYSTEME-F4: the account dialogs write
    // their dates here now; `toLocaleDateString()` never threw on a language.
    it.each(['en-', 'xx_YY_ZZ!'])(
        'writes a date in English rather than throwing on the language %p',
        (locale) => {
            const date = '2099-12-31T12:00:00.000Z';

            expect(formatWithIntl(date, { locale, timeZone: 'UTC' })).toBe(
                '12/31/2099'
            );
        }
    );

    it('still throws on wrong options', () => {
        expect(() =>
            formatWithIntl('2099-12-31T12:00:00.000Z', {
                locale: 'en-',
                timeZone: 'Nowhere/Never',
            })
        ).toThrow(RangeError);
    });
});
