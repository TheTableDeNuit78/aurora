import { EpgProgram } from '@iptvnator/shared/interfaces';
import { EpgProgramCache } from './epg-program-cache';

describe('EpgProgramCache', () => {
    const at = (time: string) => Date.parse(`2026-05-23T${time}Z`);
    const bulletin = {
        channel: 'news',
        start: '2026-05-23T10:00:00.000Z',
        stop: '2026-05-23T12:00:00.000Z',
        title: 'Bulletin',
    } as EpgProgram;
    const guide = ['https://playlist.example/guide.xml'];
    let offsetMinutes: number;
    let cache: EpgProgramCache;

    beforeEach(() => {
        jest.useFakeTimers({ now: at('10:59:00.000') });
        offsetMinutes = 0;
        cache = new EpgProgramCache(
            () => offsetMinutes,
            () => (source) => source
        );
    });

    afterEach(() => jest.useRealTimers());

    // The lock of 5-DIRECT-M3U-REVENU-EMISSIONS-DES-LA-1RE-IMAGE-F4: an answer
    // was thrown away after its minute, and the page opened again came empty.
    it.each([
        ['a guide', guide, (id: string) => cache.keyFor(id, guide)],
        ['every guide', [], (id: string) => id],
    ])(
        'says what %s said last while it is on, and never takes it for an answer',
        (_scope, sourceUrls, keyOf) => {
            const said = (clock = '11:30:00.000') =>
                Array.from(
                    cache
                        .lastOnAir(['news', 'sport'], sourceUrls, at(clock))
                        .keys()
                );
            const hear = (program: EpgProgram | null) =>
                cache.set(keyOf('news'), program, cache.startLookup());
            expect(said()).toEqual([]);

            hear(bulletin);
            cache.set(keyOf('sport'), null, cache.startLookup());
            expect(cache.get(keyOf('news'))?.program).toBe(bulletin);
            jest.setSystemTime(at('11:30:00.000'));
            expect(cache.get(keyOf('news'))).toBeUndefined();
            expect(said()).toEqual(['news']);

            // Not on yet, on, over.
            expect(said('09:59:59.999')).toEqual([]);
            expect(said('10:00:00.000')).toEqual(['news']);
            expect(said('11:59:59.999')).toEqual(['news']);
            expect(said('12:00:00.000')).toEqual([]);

            // Asked under another display offset, or in another guide.
            offsetMinutes = 60;
            expect(said()).toEqual([]);
            offsetMinutes = 0;
            const other = ['https://other.example/guide.xml'];
            expect(
                cache.lastOnAir(['news'], other, at('11:30:00.000')).size
            ).toBe(0);

            // The next answer replaces it, « nothing on » included.
            hear(null);
            expect(said()).toEqual([]);
            hear(bulletin);
            cache.clear();
            expect(said()).toEqual([]);
        }
    );
});
