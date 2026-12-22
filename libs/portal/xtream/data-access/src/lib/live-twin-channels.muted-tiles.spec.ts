import {
    indexLiveVersions,
    liveListOrder,
    liveMutedTiles,
    liveTileFaces,
    type LiveVersionRow,
} from './live-twin-channels.util';

const row = (xtream_id: number, name: string | null): LiveVersionRow => ({
    xtream_id,
    name,
});
const ids = (...values: number[]) => new Set(values.map(String));

// 3R-MASQUER-N-EXE (C336 a, Hugo, 4 Dec 2026 at 00:15: « (a) Seulement les
// ⚠ vus »): the switch's (N) counts the tiles the grid draws with a ⚠, and
// it hides each of them whole.
describe('liveMutedTiles', () => {
    const shown = row(1, 'FR - PPV 132');
    const dead = row(2, 'FR - PPV 132');
    const alone = row(3, 'FR - KNICKS');
    const raw = [shown, dead, alone];
    let account: ReturnType<typeof indexLiveVersions>['byId'];
    beforeEach(() => {
        account = indexLiveVersions(raw).byId;
    });

    it('reads each tile on the version « Tout » shows, and hands all its muted ones', () => {
        const tiles = liveTileFaces([shown, alone]);
        expect(
            liveMutedTiles(ids(2, 3), ids(2, 3), account, tiles, null)
        ).toEqual({ count: 1, ids: new Set([3]) });
        expect(
            liveMutedTiles(ids(1, 2, 3), ids(1, 2, 3), account, tiles, null)
        ).toEqual({ count: 2, ids: new Set([1, 2, 3]) });
    });

    it('finds again, by the account order, the version the switch hid from « Tout »', () => {
        // The muted version comes first: hidden, « Tout » shows the other.
        const order = liveListOrder([dead, shown, alone]);
        const tiles = liveTileFaces([shown]);
        expect(
            liveMutedTiles(ids(2, 3), ids(2, 3), account, tiles, order)
        ).toEqual({ count: 2, ids: new Set([2, 3]) });
        // It comes after: never shown, never counted.
        expect(
            liveMutedTiles(
                ids(2, 3),
                ids(2, 3),
                account,
                tiles,
                liveListOrder(raw)
            )
        ).toEqual({ count: 1, ids: new Set([3]) });
    });

    it('counts a nameless channel as its own tile, and no channel the account lacks', () => {
        const nameless = row(4, null);
        const other = row(5, '');
        const list = [nameless, other];
        const byId = indexLiveVersions(list).byId;
        expect(
            liveMutedTiles(
                ids(4, 5, 9),
                ids(4, 5, 9),
                byId,
                liveTileFaces(list),
                null
            )
        ).toEqual({ count: 2, ids: new Set([4, 5]) });
    });

    it('counts each ⚠ as its own tile until the account is read, and none without a ⚠', () => {
        expect(
            liveMutedTiles(ids(7, 8), ids(7, 8), new Map(), new Map(), null)
        ).toEqual({ count: 2, ids: new Set([7, 8]) });
        expect(
            liveMutedTiles(null, ids(2), account, liveTileFaces(raw), null)
        ).toEqual({ count: 0, ids: new Set() });
    });
});
