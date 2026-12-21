import { isRadioStation, withoutRadioStations } from './radio-station.util';

describe('radio stations (Aurora has no radio — Hugo, 17 Nov 2026 at 03:16)', () => {
    it('recognises the radio="true" flag of an M3U list, whatever its case or spaces', () => {
        expect(isRadioStation({ radio: 'true' })).toBe(true);
        expect(isRadioStation({ radio: ' TRUE ' })).toBe(true);
        expect(isRadioStation({ radio: true })).toBe(true);
    });

    it('keeps every other row', () => {
        expect(isRadioStation({ radio: 'false' })).toBe(false);
        expect(isRadioStation({ radio: '' })).toBe(false);
        expect(isRadioStation({ radio: undefined })).toBe(false);
        expect(isRadioStation({ radio: 1 })).toBe(false);
        expect(isRadioStation({})).toBe(false);
        expect(isRadioStation(null)).toBe(false);
        expect(isRadioStation(undefined)).toBe(false);
    });

    it('drops the stations and keeps the order of the rest', () => {
        const items = [
            { id: 'tv1', radio: '' },
            { id: 'r1', radio: 'true' },
            { id: 'tv2', radio: 'false' },
            { id: 'r2', radio: 'TRUE' },
            { id: 'tv3' },
        ];

        expect(withoutRadioStations(items).map((item) => item.id)).toEqual([
            'tv1',
            'tv2',
            'tv3',
        ]);
    });

    it('returns the same array when there is no station', () => {
        const items = [{ id: 'tv1', radio: '' }, { id: 'tv2' }];

        expect(withoutRadioStations(items)).toBe(items);
        expect(withoutRadioStations([])).toEqual([]);
    });
});
