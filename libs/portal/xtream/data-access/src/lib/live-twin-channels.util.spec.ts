import {
    groupLiveTwins,
    liveTwinKey,
    liveTwinsOf,
} from './live-twin-channels.util';

const row = (xtream_id: number, title: string, category_id = 1) => ({
    xtream_id,
    title,
    category_id,
});

// Idea 3 (Hugo, 22 Nov 2026 at 14:56; the old Direct's D303): the channels
// a provider sends twice under the same name are one channel.
describe('live twin channels', () => {
    it('keys a channel by its name, case and spaces aside', () => {
        expect(liveTwinKey('FR - FRANCE 2')).toBe('fr - france 2');
        expect(liveTwinKey('  fr -  France   2 ')).toBe('fr - france 2');
        expect(liveTwinKey('İNŞAAT TV')).toBe(liveTwinKey('inşaat tv'));
    });

    it('never joins two channels the quality or the accent tells apart', () => {
        expect(liveTwinKey('FR - CANAL+ HD')).not.toBe(
            liveTwinKey('FR - CANAL+ 4K')
        );
        expect(liveTwinKey('FR - CANAL+ HD')).not.toBe(
            liveTwinKey('FR - CANAL+')
        );
        expect(liveTwinKey('TÉLÉ 1')).not.toBe(liveTwinKey('TELE 1'));
    });

    // Idea 7 (C104 A): the name as the tile writes it, without its frames.
    it('reads a name without its frames', () => {
        expect(liveTwinKey('CAFR - LCN HD ◉')).toBe(
            liveTwinKey('CAFR - LCN HD')
        );
        expect(liveTwinKey('FR| DISNEY+ 5 - ')).toBe(
            liveTwinKey('FR| DISNEY+ 5')
        );
        expect(liveTwinKey('FR - TF1 FHD ◉')).not.toBe(liveTwinKey('FR - TF1'));
    });

    it('keeps the first row of each channel, in the list’s order', () => {
        const first = row(1, 'FR - FRANCE 2');
        const other = row(2, 'FR - TF1');
        const twin = row(3, 'fr - france 2', 2);
        const third = row(4, 'FR - FRANCE 2 ');

        expect(groupLiveTwins([first, other, twin, third])).toEqual([
            first,
            other,
        ]);
        expect(groupLiveTwins([twin, other, first])).toEqual([twin, other]);
    });

    it('hands the same list back when no channel comes twice', () => {
        const rows = [row(1, 'FR - TF1'), row(2, 'FR - M6')];

        expect(groupLiveTwins(rows)).toBe(rows);
    });

    it('never groups rows without a name', () => {
        const rows = [row(1, ''), row(2, '  '), { xtream_id: 3, title: null }];

        expect(groupLiveTwins(rows)).toBe(rows);
    });

    it('reads the API’s name when a row has no title', () => {
        const first = { xtream_id: 1, name: 'FR - LCI' };
        const twin = { xtream_id: 2, name: 'FR - LCI' };

        expect(groupLiveTwins([first, twin])).toEqual([first]);
    });

    it('groups within each scope only, for a category’s count', () => {
        const general = row(1, 'FR - FRANCE 2', 1);
        const caribbean = row(2, 'FR - FRANCE 2', 2);
        const backup = row(3, 'FR - FRANCE 2', 1);

        expect(
            groupLiveTwins([general, caribbean, backup], (item) =>
                String(item.category_id)
            )
        ).toEqual([general, caribbean]);
    });

    it('finds a channel’s other streams, never its own nor a copy of it', () => {
        const channel = row(1, 'FR - DAZN 1 FHD', 1);
        const copy = row(1, 'FR - DAZN 1 FHD', 2);
        const twin = row(2, 'FR - DAZN 1 FHD', 3);
        const sameTwinElsewhere = row(2, 'FR - DAZN 1 FHD', 4);
        const third = row(5, 'fr - dazn 1 fhd', 1);
        const other = row(6, 'FR - DAZN 2 FHD', 1);

        expect(
            liveTwinsOf(channel, [
                channel,
                copy,
                other,
                twin,
                sameTwinElsewhere,
                third,
            ])
        ).toEqual([twin, third]);
        expect(liveTwinsOf(row(9, ''), [row(10, '')])).toEqual([]);
    });
});
