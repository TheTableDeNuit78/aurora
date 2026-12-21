import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { VodDetailsPositionState } from './vod-details-position-state';

/**
 * C145 d5 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
 * ect »): a film already started showed its sheet without « Reprendre » and
 * its bar for a frame — the page read its row over IPC while the catalog's
 * positions held it already — then pushed its head up 26 px (measured on
 * Hugo's provider, « Bury the Devil », 25 Nov 2026 at 22:50).
 */
const row = (
    contentXtreamId: number,
    positionSeconds = 1200
): PlaybackPositionData => ({
    contentXtreamId,
    contentType: 'vod',
    positionSeconds,
    durationSeconds: 5400,
});

function pendingRead() {
    let answer!: (value: PlaybackPositionData | null) => void;
    const read = () =>
        new Promise<PlaybackPositionData | null>((resolve) => {
            answer = resolve;
        });
    return {
        read,
        answer: (value: PlaybackPositionData | null) => answer(value),
    };
}

describe('VodDetailsPositionState: the row the catalog holds (C145 d5)', () => {
    let route: { playlistId: string; contentId: number };
    let state: VodDetailsPositionState;

    beforeEach(() => {
        route = { playlistId: 'p1', contentId: 7 };
        state = new VodDetailsPositionState({
            playlistId: () => route.playlistId,
            contentId: () => route.contentId,
            alternative: () => null,
        });
    });

    it('draws it at once, before the read answers, which then has the last word', async () => {
        const { read, answer } = pendingRead();
        const loading = state.load('p1', 7, read, row(7));

        expect(state.route()).toEqual(row(7));
        expect(state.last()).toEqual(row(7));
        expect(state.hasResumable()).toBe(true);
        // Actions still wait for the stored row.
        expect(state.loaded()).toBe(false);

        answer(row(7, 1300));
        await loading;
        expect(state.route()).toEqual(row(7, 1300));
        expect(state.loaded()).toBe(true);
    });

    it('drops the film before at once when the catalog has no row for this one', async () => {
        const first = pendingRead();
        const loadingFirst = state.load('p1', 7, first.read, undefined);
        first.answer(row(7));
        await loadingFirst;
        expect(state.route()).toEqual(row(7));

        route.contentId = 8;
        const { read } = pendingRead();
        void state.load('p1', 8, read, null);

        expect(state.route()).toBeNull();
        expect(state.hasResumable()).toBe(false);
    });

    it('keeps the row the page already shows for this film (a reload while open)', async () => {
        const first = pendingRead();
        const loadingFirst = state.load('p1', 7, first.read, undefined);
        first.answer(row(7, 1500));
        await loadingFirst;

        const { read } = pendingRead();
        void state.load('p1', 7, read, row(7, 1200));

        expect(state.route()).toEqual(row(7, 1500));
    });

    it('waits for the read when the catalog does not know yet', async () => {
        const { read, answer } = pendingRead();
        const loading = state.load('p1', 7, read, undefined);

        expect(state.route()).toBeNull();

        answer(row(7));
        await loading;
        expect(state.route()).toEqual(row(7));
    });
});
