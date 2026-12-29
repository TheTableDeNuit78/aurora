import { signal } from '@angular/core';
import { MERGE_DUPLICATES_STORAGE_PREFIX } from '@iptvnator/portal/xtream/data-access';
import { createXtreamMergeDuplicates } from './xtream-merge-duplicates';

function fakeStore() {
    const selectedContentType = signal('vod');
    const mergeDuplicates = signal({ vod: false, series: false });
    return {
        selectedContentType,
        mergeDuplicates,
        setMergeDuplicates: jest.fn((type: 'vod' | 'series', value: boolean) =>
            mergeDuplicates.update((merge) => ({ ...merge, [type]: value }))
        ),
    };
}

describe('createXtreamMergeDuplicates', () => {
    afterEach(() => localStorage.clear());

    it('is offered on Films and Series only, off by default', () => {
        const store = fakeStore();
        const merge = createXtreamMergeDuplicates(store);
        expect(merge.supported()).toBe(true);
        expect(merge.enabled()).toBe(false);

        store.selectedContentType.set('live');
        expect(merge.supported()).toBe(false);
        merge.setEnabled(true);
        expect(store.setMergeDuplicates).not.toHaveBeenCalled();
        expect(merge.enabled()).toBe(false);
    });

    it('turns it on for the screen shown and keeps it for that screen', () => {
        const store = fakeStore();
        const merge = createXtreamMergeDuplicates(store);
        merge.setEnabled(true);
        expect(store.setMergeDuplicates).toHaveBeenCalledWith('vod', true);
        expect(merge.enabled()).toBe(true);
        expect(
            localStorage.getItem(MERGE_DUPLICATES_STORAGE_PREFIX + 'vod')
        ).toBe('1');

        store.selectedContentType.set('series');
        expect(merge.enabled()).toBe(false);
    });

    it("reads each screen's saved choice back on entry", () => {
        localStorage.setItem(MERGE_DUPLICATES_STORAGE_PREFIX + 'series', '1');
        const store = fakeStore();
        createXtreamMergeDuplicates(store).restore();
        expect(store.mergeDuplicates()).toEqual({ vod: false, series: true });
    });
});
