import { createXtreamDetailsAnswerCache } from './xtream-details-request-guard';
import { keptOnDisk } from './xtream-kept-sheets-disk';
import { sheetsAheadView, withSheetsAhead } from './xtream-sheets-ahead';

// C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
// ect »): a sheet asked ahead stays apart, in memory only, until it opens —
// hovering a grid never pushes out a sheet opened before, never writes on
// disk.

function setUp(openedMax = 3) {
    const keep = jest.fn();
    const opened = keptOnDisk(
        createXtreamDetailsAnswerCache(openedMax),
        keep,
        'answer'
    );
    const ahead = createXtreamDetailsAnswerCache(24);
    return {
        keep,
        opening: withSheetsAhead(opened, ahead),
        asking: sheetsAheadView(opened, ahead),
    };
}

describe('the sheets asked ahead (C145 d2)', () => {
    it('keeps what is asked ahead off the disk until its sheet opens, then keeps it there', () => {
        const { keep, opening, asking } = setUp();
        asking.set('vod:p:1', '{"a":1}');
        expect(keep).not.toHaveBeenCalled();
        expect(opening.keys()).toEqual([]);

        expect(opening.get('vod:p:1')).toBe('{"a":1}');

        expect(keep).toHaveBeenCalledWith({
            kind: 'vod',
            playlistId: 'p',
            itemId: '1',
            answer: '{"a":1}',
        });
        expect(opening.keys()).toEqual(['vod:p:1']);
        expect(asking.peek('vod:p:1')).toBe('{"a":1}');
    });

    it('never pushes out a sheet opened before, however many cards are hovered', () => {
        const { opening, asking } = setUp(3);
        for (const id of ['1', '2', '3']) opening.set(`vod:p:${id}`, id);
        for (let id = 100; id < 130; id++)
            asking.set(`vod:p:${id}`, String(id));

        expect(opening.keys()).toEqual(['vod:p:1', 'vod:p:2', 'vod:p:3']);
        expect(opening.get('vod:p:1')).toBe('1');
        expect(asking.peek('vod:p:105')).toBeUndefined();
        expect(asking.peek('vod:p:129')).toBe('129');
    });

    it('reads an opened sheet ahead without moving it, and draws the newer asked one', () => {
        const { opening, asking } = setUp(2);
        opening.set('vod:p:1', 'opened');
        opening.set('vod:p:2', 'second');
        expect(asking.get('vod:p:1')).toBe('opened');
        opening.set('vod:p:3', 'third');
        expect(opening.peek('vod:p:1')).toBeUndefined();

        opening.set('vod:p:2', 'old');
        asking.set('vod:p:2', 'newer');
        expect(opening.get('vod:p:2')).toBe('newer');
        opening.set('vod:p:2', 'fresh');
        expect(asking.peek('vod:p:2')).toBe('fresh');
        expect(opening.get('vod:p:2')).toBe('fresh');
    });
});
