import { signal } from '@angular/core';
import { createXtreamCatalogCountryScope } from './xtream-catalog-country-scope';

// D798 (21 Nov 2026): the Films and Series cards compare a title with the
// whole account's, as Direct compares its channels — never with another
// account's films, never on Direct's own screen.
describe('createXtreamCatalogCountryScope', () => {
    const films = [
        { name: 'FR - Love Island (US) (2019)' },
        { name: 'FR - Love Island (GB) (2019)' },
    ];
    const series = [
        { name: 'EN - Shameless (US)' },
        { name: 'EN - Shameless' },
    ];

    function setup(type: string) {
        const contentType = signal<string | null>(type);
        const store = {
            currentPlaylist: signal<{ id?: string } | null>({ id: 'p1' }),
            vodStreams: signal<readonly object[]>(films),
            vodStreamsPlaylistId: signal<string | null>('p1'),
            serialStreams: signal<readonly object[]>(series),
        };
        const scope = createXtreamCatalogCountryScope(contentType, store);
        return { contentType, store, scope };
    }

    it("gives the account's films on Films, and its series on Series", () => {
        const { contentType, scope } = setup('vod');
        expect(scope()).toBe(films);

        contentType.set('series');
        expect(scope()).toBe(series);
    });

    // The old app: « Tant que la liste n'est pas lue, le pays part »
    // (pays-qui-distinguent.ts:10-11) — an account not read yet is an empty
    // one, never another account's films.
    it("gives no films while the store still holds another account's", () => {
        const { store, scope } = setup('vod');
        store.vodStreamsPlaylistId.set('p0');
        expect(scope()).toEqual([]);

        store.vodStreamsPlaylistId.set('p1');
        expect(scope()).toBe(films);

        store.currentPlaylist.set(null);
        expect(scope()).toEqual([]);
    });

    it('gives an empty account before the titles are read, nothing on Direct', () => {
        const { contentType, store, scope } = setup('vod');
        store.vodStreams.set([]);
        expect(scope()).toEqual([]);
        // One list for « not read yet »: the account's set is worked out once.
        const notRead = scope();
        store.vodStreamsPlaylistId.set('p0');
        expect(scope()).toBe(notRead);

        contentType.set('series');
        store.serialStreams.set([]);
        expect(scope()).toEqual([]);

        contentType.set('live');
        store.serialStreams.set(series);
        expect(scope()).toBeNull();

        contentType.set(null);
        expect(scope()).toBeNull();
    });
});
