import { durationChipLabel, ratingChipLabel } from './sheet-chips';

// The old Aurora's chips under a movie's title (notes/ecrans-ancien/
// fiche-film.md:142-164, 360-414): « ★ 7.4 », « 1 h 52 », « .mkv ».
describe('sheet chips', () => {
    it('words the rating with one decimal, a zero or a stand-in as none', () => {
        expect(ratingChipLabel('7.455')).toBe('7.5');
        expect(ratingChipLabel('7.44')).toBe('7.4');
        expect(ratingChipLabel('8')).toBe('8.0');
        expect(ratingChipLabel(6.1)).toBe('6.1');
        expect(ratingChipLabel('6,25')).toBe('6.3');
        expect(ratingChipLabel('0')).toBeNull();
        expect(ratingChipLabel('0.0')).toBeNull();
        expect(ratingChipLabel('N/A')).toBeNull();
        expect(ratingChipLabel('')).toBeNull();
        expect(ratingChipLabel(undefined)).toBeNull();
    });

    it('words the duration as « 1 h 52 » or « 54 min », rounded once', () => {
        expect(durationChipLabel(6840)).toEqual({
            key: 'PORTALS.DETAIL.DURATION_CHIP_HOURS_MINUTES',
            params: { hours: 1, minutes: '54' },
        });
        // Two digits after an hour: « 2 h 09 », not « 2 h 9 ».
        expect(durationChipLabel(7744)).toEqual({
            key: 'PORTALS.DETAIL.DURATION_CHIP_HOURS_MINUTES',
            params: { hours: 2, minutes: '09' },
        });
        // 7 199 s is 120 min once rounded: « 2 h 00 », never « 1 h 60 ».
        expect(durationChipLabel(7199)).toEqual({
            key: 'PORTALS.DETAIL.DURATION_CHIP_HOURS_MINUTES',
            params: { hours: 2, minutes: '00' },
        });
        expect(durationChipLabel(3240)).toEqual({
            key: 'PORTALS.DETAIL.DURATION_MINUTES',
            params: { minutes: 54 },
        });
        expect(durationChipLabel(0)).toBeNull();
        expect(durationChipLabel(null)).toBeNull();
    });
});
