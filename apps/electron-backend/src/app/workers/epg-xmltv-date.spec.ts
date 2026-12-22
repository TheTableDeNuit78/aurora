import { parseXmltvDate, XmltvDates } from './epg-xmltv-date';

describe('parseXmltvDate', () => {
    it('normalizes XMLTV timestamps with timezone offsets', () => {
        expect(parseXmltvDate('20260415053700 +0000')).toBe(
            '2026-04-15T05:37:00.000Z'
        );
    });

    it('converts positive offsets to UTC', () => {
        expect(parseXmltvDate('20260415053700 +0200')).toBe(
            '2026-04-15T03:37:00.000Z'
        );
    });

    it('converts negative offsets to UTC', () => {
        expect(parseXmltvDate('20260415053700 -0530')).toBe(
            '2026-04-15T11:07:00.000Z'
        );
    });

    it('keeps the minutes component of zero-hour offsets', () => {
        expect(parseXmltvDate('20260415053700 +0030')).toBe(
            '2026-04-15T05:07:00.000Z'
        );
        expect(parseXmltvDate('20260415053700 -0030')).toBe(
            '2026-04-15T06:07:00.000Z'
        );
    });

    it('handles half-hour and 45-minute offsets', () => {
        expect(parseXmltvDate('20260415053700 +0545')).toBe(
            '2026-04-14T23:52:00.000Z'
        );
    });

    it('treats offset-less timestamps as UTC', () => {
        expect(parseXmltvDate('20260415053700')).toBe('2026-04-15T05:37:00Z');
    });

    // 3R-GUIDE-HEURES-AUTRES-ECRITURES-F4: each of these came back as it was,
    // and its programme was left out of the guide without a word.
    it.each([
        ['20261219200000 +01:00', '2026-12-19T19:00:00.000Z'],
        ['20261219200000 -03:30', '2026-12-19T23:30:00.000Z'],
        ['20261219200000 +01', '2026-12-19T19:00:00.000Z'],
        ['20261219200000+0100', '2026-12-19T19:00:00.000Z'],
        ['20261219200000 UTC', '2026-12-19T20:00:00.000Z'],
        ['20261219200000 gmt', '2026-12-19T20:00:00.000Z'],
        ['20261219200000Z', '2026-12-19T20:00:00.000Z'],
        ['20261219200000 CET', '2026-12-19T19:00:00.000Z'],
        ['20260719200000 CEST', '2026-07-19T18:00:00.000Z'],
        ['20261219200000 EST', '2026-12-20T01:00:00.000Z'],
        // The norm's own example (xmltv.dtd).
        ['200007281733 BST', '2000-07-28T16:33:00.000Z'],
        ['202612192000 +0100', '2026-12-19T19:00:00.000Z'],
        ['202612192000', '2026-12-19T20:00:00Z'],
        ['2026121920', '2026-12-19T20:00:00Z'],
        ['20261219', '2026-12-19T00:00:00Z'],
        [' 20261219200000 +0100 ', '2026-12-19T19:00:00.000Z'],
        ['20261219200000\t+0100\n', '2026-12-19T19:00:00.000Z'],
    ])('reads %j', (written, iso) => {
        expect(parseXmltvDate(written)).toBe(iso);
    });

    it.each([
        '',
        'tomorrow',
        '202612',
        '2026121920000',
        // India, Ireland or Israel: a wrong hour is worse than none.
        '20261219200000 IST',
        '20261219200000 +1',
        '2026-12-19T20:00:00Z',
    ])('leaves %j as it was', (written) => {
        expect(parseXmltvDate(written)).toBe(written);
    });
});

// 3R-GUIDE-VITESSE-LECTURE-MESURE-F4: 3 µs each time, 2.7 s for a guide of
// 489 000 programmes, whose dates are 18 000.
describe('XmltvDates', () => {
    const written = (second: number) =>
        `20261219${String(second).padStart(6, '0')} +0100`;

    afterEach(() => jest.restoreAllMocks());

    it('reads a date as parseXmltvDate does, the first time and the next', () => {
        const dates = new XmltvDates();
        const all = [
            '20261219200000 +0100',
            '20261219200000 -0100',
            '20261219200000',
            '20261219200000 IST',
            'demain à 20 h',
            '',
        ];

        for (const date of [...all, ...all]) {
            expect(dates.parse(date)).toBe(parseXmltvDate(date));
        }
    });

    it('works out once a date that comes back on every channel', () => {
        const workedOut = jest.spyOn(Date.prototype, 'toISOString');
        const dates = new XmltvDates();

        for (let channel = 0; channel < 100; channel++) {
            dates.parse('20261219200000 +0100');
            dates.parse('20261219210000 +0100');
        }

        expect(workedOut).toHaveBeenCalledTimes(2);
    });

    it('keeps a bounded number of them', () => {
        const workedOut = jest.spyOn(Date.prototype, 'toISOString');
        const dates = new XmltvDates();
        for (let second = 0; second <= 50_000; second++) {
            dates.parse(written(second));
        }
        workedOut.mockClear();

        dates.parse(written(50_000));
        expect(workedOut).not.toHaveBeenCalled();
        dates.parse(written(1));
        expect(workedOut).toHaveBeenCalledTimes(1);
    });
});
