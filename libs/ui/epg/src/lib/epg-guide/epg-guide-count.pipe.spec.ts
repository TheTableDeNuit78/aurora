import { EpgGuideCountPipe, formatEpgGuideCount } from './epg-guide-count.pipe';

/**
 * The Guide wrote « 2319 chaînes sur 2319 » where Direct writes « 2 319
 * chaînes » (`formatLiveCount`, `live-page-header.component.ts:19`): seen in
 * the exe on Hugo's profile, 20 nov. 2026 at 00:28
 * (`notes/ecrans-1322/verif-cases.md`, « Défauts croisés »).
 */
describe('formatEpgGuideCount', () => {
    it('groups the thousands as the language does, the way Direct does', () => {
        expect(formatEpgGuideCount(2319, 'fr')).toBe(
            new Intl.NumberFormat('fr').format(2319)
        );
        expect(formatEpgGuideCount(2319, 'fr')).toBe('2\u202f319');
        expect(formatEpgGuideCount(20979, 'en')).toBe('20,979');
        expect(formatEpgGuideCount(42, 'fr')).toBe('42');
        expect(formatEpgGuideCount(0, 'fr')).toBe('0');
    });

    it('falls back to the plain number for a code Intl refuses', () => {
        expect(formatEpgGuideCount(2319, 'not a locale!')).toBe('2319');
    });

    it('uses the default locale without a language', () => {
        const plain = new Intl.NumberFormat().format(2319);
        expect(formatEpgGuideCount(2319)).toBe(plain);
        expect(formatEpgGuideCount(2319, null)).toBe(plain);
        expect(formatEpgGuideCount(2319, '')).toBe(plain);
    });

    it('is what the pipe writes', () => {
        const pipe = new EpgGuideCountPipe();
        expect(pipe.transform(2319, 'fr')).toBe('2\u202f319');
        expect(pipe.transform(7, 'de')).toBe('7');
    });
});
