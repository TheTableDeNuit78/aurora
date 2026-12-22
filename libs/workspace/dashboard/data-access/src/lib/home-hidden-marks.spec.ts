import {
    AURORA_HOME_HIDDEN_CAP,
    AURORA_HOME_HIDDEN_EVENT,
    auroraHomeHiddenMark,
    parseAuroraHomeHiddenStore,
} from '@iptvnator/shared/interfaces';
import {
    DASHBOARD_HIDDEN_FROM_HOME_STORAGE_KEY,
    hasHomeHiddenMarks,
    heldRecentKey,
    hidesFromHome,
    loadHomeHiddenMarks,
    marksAfterHiding,
    observeHomeHiddenMarks,
    readHomeHiddenMarks,
    saveHomeHiddenMarks,
    shareOldHomeHiddenMarks,
    sharedFromOldMarks,
    sharedHomeHiddenOf,
    type HomeHiddenRow,
} from './home-hidden-marks';

const KEY = DASHBOARD_HIDDEN_FROM_HOME_STORAGE_KEY;
const T1 = 1_776_765_600; // 2026-04-21T10:00:00Z, in seconds

const xtream = (
    id: number,
    type: 'live' | 'movie' | 'series',
    viewedAt: string,
    account = 'xtream-1'
): HomeHiddenRow => ({
    id,
    type,
    playlist_id: account,
    xtream_id: 7000 + id,
    source: 'xtream',
    viewed_at: viewedAt,
});
const m3u: HomeHiddenRow = {
    id: 'u1',
    type: 'live',
    playlist_id: 'm3u-1',
    source: 'm3u',
    viewed_at: '2026-04-21T08:00:00.000Z',
};
const AT_10 = '2026-04-21T10:00:00.000Z';
const AT_11 = '2026-04-21T11:00:00.000Z';

function fakeStorage(list?: string[]) {
    const items = new Map<string, string>();
    if (list) items.set(KEY, JSON.stringify(list));
    return {
        items,
        getItem: (key: string) => items.get(key) ?? null,
        setItem: jest.fn((key: string, value: string) => {
            items.set(key, value);
        }),
    };
}
const target = () => ({ dispatchEvent: jest.fn(() => true) });

describe('C277 b1 — « Retirer de ton accueil », shared by the PC and its phone', () => {
    it('the same view, on the PC and on the phone, is the same title and second', () => {
        const pc = sharedHomeHiddenOf(xtream(91, 'movie', AT_10, 'pc-1'));
        const phone = sharedHomeHiddenOf({
            id: 91,
            type: 'movie',
            playlist_id: 'srv-1',
            xtream_id: '7091',
            source: 'xtream',
            viewed_at: '2026-04-21 10:00:00',
        });
        expect(pc).toEqual({
            account: 'pc-1',
            title: 'movie:7091',
            second: T1,
        });
        expect(phone).toEqual({
            account: 'srv-1',
            title: 'movie:7091',
            second: T1,
        });
        // Rows of this device only keep the mark of before.
        expect(sharedHomeHiddenOf(m3u)).toBeNull();
        expect(
            sharedHomeHiddenOf({ ...xtream(91, 'movie', AT_10), xtream_id: '' })
        ).toBeNull();
        expect(
            sharedHomeHiddenOf({
                ...xtream(91, 'movie', AT_10),
                viewed_at: 'x',
            })
        ).toBeNull();
    });

    it('a mark brought from the other device hides the row at once; watched again after, it comes back', () => {
        const storage = fakeStorage([]);
        const seen: boolean[] = [];
        const stop = observeHomeHiddenMarks(
            window,
            (marks) =>
                seen.push(hidesFromHome(xtream(91, 'movie', AT_10), marks)),
            storage
        );
        // What the sync does: write the list, then say so.
        storage.items.set(
            KEY,
            JSON.stringify([auroraHomeHiddenMark('xtream-1', 'movie:7091', T1)])
        );
        window.dispatchEvent(new Event(AURORA_HOME_HIDDEN_EVENT));
        expect(seen).toEqual([true]);

        const marks = loadHomeHiddenMarks(storage);
        expect(hidesFromHome(xtream(91, 'movie', AT_11), marks)).toBe(false);
        expect(hidesFromHome(xtream(91, 'movie', AT_10, 'other'), marks)).toBe(
            false
        );
        expect(hidesFromHome(xtream(92, 'movie', AT_10), marks)).toBe(false);

        stop();
        window.dispatchEvent(new Event(AURORA_HOME_HIDDEN_EVENT));
        expect(seen).toHaveLength(1);
    });

    it('the marks of before still hide their rows, and only at their date', () => {
        const marks = readHomeHiddenMarks(
            JSON.stringify([
                heldRecentKey(m3u),
                heldRecentKey(xtream(92, 'series', AT_10)),
            ])
        );
        expect(hasHomeHiddenMarks(marks)).toBe(true);
        expect(hidesFromHome(m3u, marks)).toBe(true);
        expect(hidesFromHome(xtream(92, 'series', AT_10), marks)).toBe(true);
        expect(hidesFromHome(xtream(92, 'series', AT_11), marks)).toBe(false);
        expect(hasHomeHiddenMarks(readHomeHiddenMarks('[]'))).toBe(false);
        expect(
            hasHomeHiddenMarks(
                loadHomeHiddenMarks({
                    getItem: () => {
                        throw new Error('denied');
                    },
                })
            )
        ).toBe(false);
    });

    it('« Vider »: an Xtream row gets a shared mark, another row the mark of before, a row watched again meanwhile none', () => {
        const history = [
            xtream(91, 'movie', AT_10),
            xtream(92, 'series', AT_11),
            m3u,
        ];
        const next = marksAfterHiding(
            null,
            [xtream(91, 'movie', AT_10), xtream(92, 'series', AT_10), m3u],
            history
        );
        expect(next).toEqual([
            heldRecentKey(m3u),
            auroraHomeHiddenMark('xtream-1', 'movie:7091', T1),
        ]);
        const marks = readHomeHiddenMarks(JSON.stringify(next));
        expect(history.map((row) => hidesFromHome(row, marks))).toEqual([
            true,
            false,
            true,
        ]);
    });

    it('a mark of before whose row has a new date leaves; one past what was read stays; shared marks stay', () => {
        const gone = heldRecentKey(xtream(93, 'live', AT_10));
        const past = heldRecentKey(xtream(94, 'live', AT_10));
        const shared = auroraHomeHiddenMark('xtream-1', 'movie:7091', T1);
        const next = marksAfterHiding(
            JSON.stringify([gone, past, shared, 'not json', 42]),
            [],
            [xtream(93, 'live', AT_11), xtream(91, 'movie', AT_11)]
        );
        expect(next).toEqual([past, shared]);
    });

    it('keeps the 2000 latest marks', () => {
        const old = Array.from({ length: AURORA_HOME_HIDDEN_CAP }, (_, i) =>
            auroraHomeHiddenMark('xtream-1', `movie:${i + 1}`, T1 - 10_000 + i)
        );
        const row = xtream(91, 'movie', AT_10);
        const next = marksAfterHiding(JSON.stringify(old), [row], [row]);
        expect(next).toHaveLength(AURORA_HOME_HIDDEN_CAP);
        expect(next).not.toContain(old[0]);
        expect(next).toContain(
            auroraHomeHiddenMark('xtream-1', 'movie:7091', T1)
        );
    });

    it('the marks of before of Xtream rows still at their date become shared — they hide the same views', () => {
        const at10 = xtream(91, 'movie', AT_10);
        const unread = heldRecentKey(xtream(95, 'movie', AT_10));
        const raw = JSON.stringify([
            heldRecentKey(at10),
            heldRecentKey(m3u),
            unread,
        ]);
        const history = [at10, m3u];

        const next = sharedFromOldMarks(raw, history)!;
        expect(next).toEqual([
            heldRecentKey(m3u),
            unread,
            auroraHomeHiddenMark('xtream-1', 'movie:7091', T1),
        ]);
        const before = readHomeHiddenMarks(raw);
        const after = readHomeHiddenMarks(JSON.stringify(next));
        for (const row of [...history, xtream(91, 'movie', AT_11)])
            expect(hidesFromHome(row, after)).toBe(hidesFromHome(row, before));
        expect(sharedFromOldMarks(JSON.stringify(next), history)).toBeNull();
        expect(sharedFromOldMarks(null, history)).toBeNull();
    });

    it('saves what it shares and tells this device; a storage that refuses leaves everything as it was', () => {
        const at10 = xtream(91, 'movie', AT_10);
        const storage = fakeStorage([heldRecentKey(at10)]);
        const told = target();
        const marks = shareOldHomeHiddenMarks([at10], storage, told)!;
        expect(marks.shared).toEqual({ 'xtream-1': { 'movie:7091': T1 } });
        expect(parseAuroraHomeHiddenStore(storage.items.get(KEY))).toEqual([
            auroraHomeHiddenMark('xtream-1', 'movie:7091', T1),
        ]);
        expect(told.dispatchEvent).toHaveBeenCalledTimes(1);
        expect(shareOldHomeHiddenMarks([at10], storage, told)).toBeNull();

        const full = fakeStorage([heldRecentKey(at10)]);
        const raw = full.items.get(KEY);
        full.setItem.mockImplementation(() => {
            throw new Error('quota');
        });
        const silent = target();
        expect(shareOldHomeHiddenMarks([at10], full, silent)).toBeNull();
        expect(full.items.get(KEY)).toBe(raw);
        expect(silent.dispatchEvent).not.toHaveBeenCalled();
        expect(() =>
            saveHomeHiddenMarks([heldRecentKey(m3u)], full, silent)
        ).toThrow('quota');
        expect(silent.dispatchEvent).not.toHaveBeenCalled();
    });
});
