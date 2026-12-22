import { Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { patchState, signalStore, watchState, withState } from '@ngrx/signals';
import type { ContentType } from '../../xtream-state';
import { hiddenMutedIds, withMutedTitles } from './with-muted-titles.feature';

const createTestStore = () =>
    signalStore(
        { protectedState: false },
        withState<{
            selectedContentType: ContentType;
            currentPlaylist: { id: string } | null;
        }>({
            selectedContentType: 'live',
            currentPlaylist: { id: 'a' },
        }),
        withMutedTitles()
    );
let TestStore: ReturnType<typeof createTestStore>;
beforeEach(() => {
    TestStore = createTestStore();
});

// C336 a (Hugo, 4 Dec 2026 at 00:15: « (a) Seulement les ⚠ vus »): Direct's
// switch « Masquer celles qui ne répondent pas » hides only the channels that
// show a ⚠ — a muted channel that plays by a version of its own stays listed.
describe('Direct’s switch hides only the ⚠ it shows (C336 a)', () => {
    let store: InstanceType<typeof TestStore>;

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [TestStore] });
        store = TestBed.inject(TestStore);
        store.setMutedTitles('live', 'a', new Set([1, 2, 3]));
        store.setHideMutedTitles('live', true);
    });

    it('hides the whole muted list until Direct gave the ⚠ it shows', () => {
        expect(store.mutedLiveShown()).toBeNull();
        expect(hiddenMutedIds(store)).toEqual(new Set([1, 2, 3]));
    });

    it('hides only the ⚠ shown, for the account shown', () => {
        store.setMutedLiveShown('a', new Set([3]));

        expect(hiddenMutedIds(store)).toEqual(new Set([3]));
        // Nothing copied while each ⚠ shown is still muted.
        expect(hiddenMutedIds(store)).toBe(store.mutedLiveShown()?.ids);
    });

    it('never reads the ⚠ another account showed: the whole list, as before', () => {
        store.setMutedLiveShown('b', new Set([3]));

        expect(hiddenMutedIds(store)).toEqual(new Set([1, 2, 3]));
    });

    it('hides none once every muted channel plays by a version', () => {
        store.setMutedLiveShown('a', new Set());

        expect(hiddenMutedIds(store)).toBeNull();
    });

    it('hides none while the switch is off', () => {
        store.setMutedLiveShown('a', new Set([3]));
        store.setHideMutedTitles('live', false);

        expect(hiddenMutedIds(store)).toBeNull();
    });

    it('never hides a ⚠ shown whose channel left the muted list', () => {
        store.setMutedLiveShown('a', new Set([2, 3]));

        store.setMutedTitles('live', 'a', new Set([1, 3]));
        expect(hiddenMutedIds(store)).toEqual(new Set([3]));

        store.setMutedTitles('live', 'a', new Set([1]));
        expect(hiddenMutedIds(store)).toBeNull();

        // The muted list of another account: nothing of it is hidden here.
        store.setMutedTitles('live', 'b', new Set([2, 3]));
        expect(hiddenMutedIds(store)).toBeNull();
    });

    it('leaves Films as it was: its whole muted list', () => {
        store.setMutedLiveShown('a', new Set([3]));
        store.setMutedVod('a', new Set([1, 2, 3]));
        store.setHideMutedVod(true);
        patchState(store, { selectedContentType: 'vod' });

        expect(hiddenMutedIds(store)).toEqual(new Set([1, 2, 3]));
    });

    it('writes nothing when the same ⚠ come back for the same account', () => {
        store.setMutedLiveShown('a', new Set([3, 2]));
        const shown = store.mutedLiveShown();
        // Each write of the store's state, as it happens.
        const writes = jest.fn();
        watchState(store, writes, { injector: TestBed.inject(Injector) });
        writes.mockClear(); // its first call, at once

        store.setMutedLiveShown('a', new Set([2, 3]));
        expect(writes).not.toHaveBeenCalled();
        expect(store.mutedLiveShown()).toBe(shown);

        store.setMutedLiveShown('a', new Set([2]));
        expect(writes).toHaveBeenCalledTimes(1);
        expect(store.mutedLiveShown()).toEqual({
            playlistId: 'a',
            ids: new Set([2]),
        });

        // The same ids, another account: written.
        store.setMutedLiveShown('b', new Set([2]));
        expect(writes).toHaveBeenCalledTimes(2);
        expect(store.mutedLiveShown()).toEqual({
            playlistId: 'b',
            ids: new Set([2]),
        });
    });
});
