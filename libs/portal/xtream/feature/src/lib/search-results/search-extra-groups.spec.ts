import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import type { DownloadItem } from '@iptvnator/services';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    accountKindLabel,
    accountName,
    accountOpenCommands,
    downloadedSeriesCommands,
    matchingAccounts,
    matchingCollectionItems,
    matchingDownloadedFiles,
    matchingDownloadedSeries,
    parseSearchOrigin,
    titleMatchesTerm,
} from './search-extra-groups';

function download(overrides: Partial<DownloadItem>): DownloadItem {
    return {
        id: 1,
        playlistId: 'p1',
        xtreamId: 10,
        contentType: 'vod',
        title: 'Matrix',
        status: 'completed',
        ...overrides,
    } as DownloadItem;
}

function favorite(overrides: Partial<UnifiedCollectionItem>) {
    return {
        uid: 'xtream::p1::5',
        name: 'Matrix',
        contentType: 'movie',
        sourceType: 'xtream',
        playlistId: 'p1',
        playlistName: 'Compte 1',
        ...overrides,
    } as UnifiedCollectionItem;
}

describe('C200 account search groups — the pure parts', () => {
    it('reads the page the search came from, nothing else (Réglages has none)', () => {
        expect(parseSearchOrigin('downloads')).toBe('downloads');
        expect(parseSearchOrigin('global-favorites')).toBe('global-favorites');
        expect(parseSearchOrigin('global-recent')).toBe('global-recent');
        expect(parseSearchOrigin('sources')).toBe('sources');
        expect(parseSearchOrigin('settings')).toBeNull();
        expect(parseSearchOrigin('')).toBeNull();
        expect(parseSearchOrigin(null)).toBeNull();
    });

    it('matches every word, without case nor accents, in any order', () => {
        expect(titleMatchesTerm('Le Bureau des Légendes', 'legendes bur')).toBe(
            true
        );
        expect(titleMatchesTerm('ÉTÉ 85', 'été')).toBe(true);
        expect(titleMatchesTerm('Matrix', 'matrix reloaded')).toBe(false);
        expect(titleMatchesTerm('Matrix', '   ')).toBe(false);
    });

    // 3R-RECHERCHE-SANS-ACCENTS-F5 (Hugo, 9 Dec 2026: « si je mets pas
    // d'accent ou de ' par exemple a l'homme … »).
    it('matches a word typed without its apostrophe or hyphen, or with the other apostrophe', () => {
        expect(titleMatchesTerm('À l’homme qui rit', 'a lhomme')).toBe(true);
        expect(titleMatchesTerm('À l’homme qui rit', "a l'homme")).toBe(true);
        expect(titleMatchesTerm('À l’homme qui rit', 'qui lhomme')).toBe(true);
        expect(titleMatchesTerm('Spider-Man', 'spiderman')).toBe(true);
        expect(titleMatchesTerm('Homme de fer', 'lhomme')).toBe(false);
        // A pasted title, its signs written another way (3.47).
        expect(
            titleMatchesTerm('Mission : Impossible', 'Mission: Impossible')
        ).toBe(true);
    });

    it('keeps only this account’s finished films and loose episodes', () => {
        const items = [
            download({ id: 1, title: 'Matrix' }),
            download({ id: 2, title: 'Matrix', playlistId: 'p2' }),
            download({ id: 3, title: 'Matrix', status: 'downloading' }),
            download({ id: 4, title: 'Matrix', contentType: 'catchup' }),
            download({
                id: 5,
                title: 'Matrix - E01 - Pilote',
                contentType: 'episode',
            }),
            download({
                id: 6,
                title: 'Matrix - S01E01 - Pilote',
                contentType: 'episode',
                seriesXtreamId: 42,
            }),
            download({ id: 7, title: 'Alien' }),
        ];

        expect(
            matchingDownloadedFiles(items, 'p1', 'matrix').map((i) => i.id)
        ).toEqual([1, 5]);
    });

    it('makes one card per downloaded series, named as on the Downloads page', () => {
        const items = [
            download({
                id: 11,
                title: 'Breaking Bad - S01E01 - Pilote',
                contentType: 'episode',
                seriesXtreamId: 42,
            }),
            download({
                id: 12,
                title: 'Breaking Bad - S01E02 - Le Chat dans le sac',
                contentType: 'episode',
                seriesXtreamId: 42,
                posterUrl: 'http://x/bb.jpg',
            }),
            download({
                id: 13,
                title: 'Breaking Bad - S01E03 - En cours',
                contentType: 'episode',
                seriesXtreamId: 42,
                status: 'downloading',
            }),
            download({
                id: 14,
                title: 'Dark - S01E01 - Secrets',
                contentType: 'episode',
                seriesXtreamId: 7,
            }),
            download({
                id: 15,
                title: 'Breaking Bad - S02E01 - Autre compte',
                contentType: 'episode',
                seriesXtreamId: 42,
                playlistId: 'p2',
            }),
        ];

        expect(matchingDownloadedSeries(items, 'p1', 'breaking')).toEqual([
            {
                seriesXtreamId: 42,
                title: 'Breaking Bad',
                posterUrl: 'http://x/bb.jpg',
                episodes: 2,
            },
        ]);
        // Its poster kept on this PC, from any of its files (idea 138).
        const kept = items.map((item) =>
            item.id === 11
                ? { ...item, keptImages: { 'http://x/bb.jpg': 'file:///bb' } }
                : item
        );
        expect(
            matchingDownloadedSeries(kept, 'p1', 'breaking')[0].posterUrl
        ).toBe('file:///bb');
        // An episode's own name finds its series too.
        expect(
            matchingDownloadedSeries(items, 'p1', 'secrets').map((s) => s.title)
        ).toEqual(['Dark']);
    });

    it('builds the one link to a downloaded series (C200 Qb b)', () => {
        expect(downloadedSeriesCommands('p1', 42)).toEqual({
            commands: ['/workspace', 'xtreams', 'p1', 'downloads'],
            queryParams: { serie: '42' },
        });
    });

    it('offers the favorites that match and that their account still has', () => {
        const items = [
            favorite({ uid: 'a', name: 'Matrix' }),
            favorite({ uid: 'b', name: 'Matrix', catalogStatus: 'missing' }),
            favorite({ uid: 'c', name: 'Alien' }),
            favorite({ uid: 'd', name: 'Matrix', sourceType: 'm3u' }),
        ];

        expect(
            matchingCollectionItems(items, 'matrix').map((i) => i.uid)
        ).toEqual(['a', 'd']);
    });

    it('names, labels and opens an account as the Comptes page does', () => {
        const xtream = {
            _id: 'x1',
            title: 'Mon fournisseur',
            serverUrl: 'http://server',
            username: 'u',
            password: 'p',
        } as PlaylistMeta;
        const stalker = {
            _id: 's1',
            title: 'Portail',
            macAddress: '00:1A',
            portalUrl: 'http://portal',
        } as PlaylistMeta;
        const m3u = { _id: 'm1', title: 'Ma playlist' } as PlaylistMeta;

        expect(accountName(xtream)).toBe('Mon fournisseur');
        expect(
            matchingAccounts([xtream, stalker, m3u], 'fournisseur').map(
                (a) => a._id
            )
        ).toEqual(['x1']);
        expect([xtream, stalker, m3u].map(accountKindLabel)).toEqual([
            'Xtream',
            'Stalker',
            'M3U',
        ]);
        expect(accountOpenCommands(stalker, true)).toEqual([
            '/workspace',
            'stalker',
            's1',
        ]);
        expect(accountOpenCommands(m3u, true)).toEqual([
            '/workspace',
            'playlists',
            'm1',
        ]);
        expect(accountOpenCommands(xtream, false)).toEqual([
            '/workspace',
            'xtreams',
            'x1',
        ]);
        expect(accountOpenCommands(xtream, true)[3]).toBeTruthy();
    });
});
