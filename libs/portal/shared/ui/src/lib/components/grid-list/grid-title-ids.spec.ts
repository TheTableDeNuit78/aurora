import { inGridTitleIds } from './grid-title-ids';

// The grid's marks (muted, opened, unchecked) read a title's id as its list
// keeps it: the provider id, else a series' own, else the stream's.
describe('inGridTitleIds', () => {
    const ids = new Set(['11', '77', '5']);

    it('holds nothing without a list, or with an empty one', () => {
        expect(inGridTitleIds(null, { xtream_id: 11 }, 'live')).toBe(false);
        expect(inGridTitleIds(new Set(), { xtream_id: 11 }, 'live')).toBe(
            false
        );
    });

    it('reads the provider id first, whatever the kind', () => {
        expect(
            inGridTitleIds(ids, { xtream_id: 11, stream_id: 99 }, 'vod')
        ).toBe(true);
        expect(
            inGridTitleIds(ids, { xtream_id: 12, series_id: 77 }, 'series')
        ).toBe(false);
    });

    it("reads a series' own id, and any other kind's stream id", () => {
        expect(inGridTitleIds(ids, { series_id: 77 }, 'series')).toBe(true);
        expect(inGridTitleIds(ids, { stream_id: 77 }, 'series')).toBe(false);
        expect(inGridTitleIds(ids, { stream_id: 5 }, 'live')).toBe(true);
        expect(inGridTitleIds(ids, { series_id: 5 }, 'live')).toBe(false);
    });

    it('holds no card without an id', () => {
        expect(inGridTitleIds(new Set(['']), { xtream_id: '' }, 'live')).toBe(
            false
        );
        expect(inGridTitleIds(ids, {}, 'vod')).toBe(false);
    });
});
