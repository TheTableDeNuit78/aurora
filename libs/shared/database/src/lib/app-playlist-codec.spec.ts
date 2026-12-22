import {
    buildPlaylistRow,
    parseAppPlaylist,
    PLAYLIST_TYPES,
} from './app-playlist-codec';
import type { NewPlaylist, Playlist as PlaylistRow } from './schema';

function rowOf(document: Record<string, unknown>): NewPlaylist {
    const row = buildPlaylistRow(document);
    if (!row) {
        throw new Error('Expected the document to produce a row');
    }
    return row;
}

/** What SQLite hands back for a row written from `row`. */
function storedRow(row: NewPlaylist, payload?: string | null): PlaylistRow {
    const nullable = Object.fromEntries(
        Object.entries(row).map(([key, value]) => [key, value ?? null])
    );
    return {
        dateCreated: '2026-10-01 00:00:00',
        ...nullable,
        payload: payload === undefined ? (row.payload ?? null) : payload,
    } as PlaylistRow;
}

describe('app playlist codec', () => {
    const m3uDocument = {
        _id: 'm3u-1',
        title: 'Family',
        url: 'https://example.test/list.m3u',
        count: 1,
        importDate: '2026-10-01T00:00:00.000Z',
        lastUsage: '2026-10-02T00:00:00.000Z',
        favorites: ['https://example.test/a'],
        recentlyViewed: [],
        autoRefresh: true,
        hiddenGroupTitles: ['Adult'],
        playlist: {
            header: { raw: '#EXTM3U' },
            items: [
                {
                    id: 'a',
                    url: 'https://example.test/a',
                    raw: '#EXTINF:-1,A',
                },
            ],
        },
    };

    it('round-trips explicit EPG opt-out without reading the payload', () => {
        const row = storedRow(rowOf({ ...m3uDocument, autoImportEpg: false }));
        expect(parseAppPlaylist(row)['autoImportEpg']).toBe(false);
        expect(
            parseAppPlaylist({ ...row, payload: null })['autoImportEpg']
        ).toBe(false);
        expect(
            parseAppPlaylist(storedRow(rowOf(m3uDocument)))['autoImportEpg']
        ).toBeUndefined();
    });

    it.each([false, true])(
        'keeps unknown EPG provenance in a legacy row (metadata only: %s)',
        (metadataOnly) => {
            const guide = 'https://guide.example.test/legacy.xml';
            const row = rowOf({ ...m3uDocument, epgUrls: [guide] });
            const decoded = parseAppPlaylist(
                storedRow(row, metadataOnly ? null : undefined)
            );
            expect(decoded).toMatchObject({
                epgUrls: [guide],
                detectedEpgUrls: [],
                manualEpgUrls: [],
            });
            expect(parseAppPlaylist(storedRow(rowOf(decoded)))).toMatchObject({
                epgUrls: [guide],
                detectedEpgUrls: [],
                manualEpgUrls: [],
            });
        }
    );

    it('round-trips an M3U document through a stored row', () => {
        const row = rowOf(m3uDocument);

        expect(row).toMatchObject({
            id: 'm3u-1',
            name: 'Family',
            type: PLAYLIST_TYPES.M3U_URL,
            url: 'https://example.test/list.m3u',
            autoRefresh: true,
            count: 1,
        });
        expect(parseAppPlaylist(storedRow(row))).toMatchObject({
            _id: 'm3u-1',
            title: 'Family',
            favorites: ['https://example.test/a'],
            hiddenGroupTitles: ['Adult'],
            playlist: m3uDocument.playlist,
        });
    });

    it('reads metadata from columns when the payload is not selected', () => {
        const row = rowOf(m3uDocument);
        const meta = parseAppPlaylist(storedRow(row, null));

        expect(meta).toMatchObject({
            _id: 'm3u-1',
            title: 'Family',
            count: 1,
            favorites: ['https://example.test/a'],
            url: 'https://example.test/list.m3u',
        });
        expect(meta['playlist']).toBeUndefined();
    });

    it('infers the provider type from the document', () => {
        expect(
            buildPlaylistRow({ _id: 'x', serverUrl: 'http://panel.test' })?.type
        ).toBe(PLAYLIST_TYPES.XTREAM);
        expect(
            buildPlaylistRow({
                _id: 's',
                macAddress: '00:1A:79:00:00:01',
                portalUrl: 'http://portal.test/c',
            })
        ).toMatchObject({
            type: PLAYLIST_TYPES.STALKER,
            url: 'http://portal.test/c',
        });
        expect(
            buildPlaylistRow({ _id: 'f', filePath: '/tmp/list.m3u' })?.type
        ).toBe(PLAYLIST_TYPES.M3U_FILE);
        expect(buildPlaylistRow({ _id: 't' })?.type).toBe(
            PLAYLIST_TYPES.M3U_TEXT
        );
    });

    it('refuses a document without an id', () => {
        expect(buildPlaylistRow({ title: 'No id' })).toBeNull();
    });

    /**
     * 3R-FIREBASE-M3U-1ER-FAVORI-RENVOIE-COMPTE-F2 and
     * 3R-FIREBASE-M3U-1ER-RAFRAICHI-RENVOIE-COMPTE-F2 (seen in the app on
     * 21 Dec 2026): the first favourite, and the first refresh, of a list
     * just added sent the whole list to Firebase again — the stored row
     * changed at its first rewrite (the four EPG lists, absent at the add,
     * came back as `[]`; a refresh put `updateState` in the payload). Every
     * column the backup reads must come back the same; the favourites and
     * the history leave apart (account-lists), where `[]` and NULL are both
     * empty.
     */
    describe('a document written, read back and written again changes nothing the backup reads', () => {
        const guide = 'http://epg.test/guide.xml';
        // As the app adds a list by its address (createPlaylistObject).
        const added = {
            _id: 'm3u-2',
            filename: 'Essai',
            title: 'Essai',
            count: 1,
            playlist: m3uDocument.playlist,
            importDate: '2026-12-21T16:58:00.000Z',
            lastUsage: '2026-12-21T16:58:00.000Z',
            favorites: [],
            autoRefresh: false,
            url: 'http://127.0.0.1:3240/essai.m3u',
        };
        const xtream = {
            _id: 'x-1',
            title: 'Panel',
            serverUrl: 'http://panel.test',
            username: 'u',
            password: 'p',
            count: 0,
            importDate: '2026-12-01T00:00:00.000Z',
            lastUsage: '2026-12-01T00:00:00.000Z',
            autoRefresh: false,
        };
        const withoutOwnLists = (row: NewPlaylist) => {
            const rest: Record<string, unknown> = { ...row };
            delete rest['favorites'];
            delete rest['recentlyViewed'];
            return rest;
        };

        it.each([
            ['an M3U list just added, without any EPG list', added],
            [
                'an M3U list whose header names its guide',
                { ...added, epgUrls: [guide], detectedEpgUrls: [guide] },
            ],
            ['an Xtream account', xtream],
        ])('%s', (_name, document) => {
            const first = rowOf(document);
            const again = rowOf(parseAppPlaylist(storedRow(first)));
            expect(withoutOwnLists(again)).toEqual(withoutOwnLists(first));
        });

        it('a refresh that succeeded writes the list as it was before it', () => {
            // mergeRefreshedPlaylist sets PlaylistUpdateState.UPDATED (0).
            expect(rowOf({ ...added, updateState: 0 })).toEqual(rowOf(added));
        });

        it('a refresh that failed is still read back as failed', () => {
            const failed = rowOf({ ...added, updateState: 2 });
            expect(parseAppPlaylist(storedRow(failed))['updateState']).toBe(2);
        });
    });

    it('never logs the content of a malformed stored value', () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {
            /* silenced */
        });
        try {
            const row = rowOf(m3uDocument);
            parseAppPlaylist(
                storedRow(row, '{"title":"x","password":hunter2-secret}')
            );

            const logged = warn.mock.calls
                .flat()
                .map((arg) =>
                    arg instanceof Error
                        ? `${arg.name}: ${arg.message} ${arg.stack}`
                        : String(arg)
                )
                .join(' ');
            expect(warn).toHaveBeenCalled();
            expect(logged).not.toContain('hunter2');
        } finally {
            warn.mockRestore();
        }
    });
});
