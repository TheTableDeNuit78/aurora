import type { DownloadItem } from '@iptvnator/services';
import { buildDownloadManagerViewModel } from './download-manager.viewmodel';

// 4-22, monter ou descendre un téléchargement (C553 A, 3: « la liste affichée
// = l'ordre de départ, et il survit au redémarrage »): « En cours » lists the
// running one, then the waiting ones by their place in the queue, then — for
// the rows older than the order — by date added, as Electron starts them.

function download(
    id: number,
    overrides: Partial<DownloadItem> = {}
): DownloadItem {
    return {
        id,
        playlistId: 'playlist-a',
        xtreamId: id * 10,
        contentType: 'vod',
        title: `Download ${id}`,
        url: `https://example.test/${id}`,
        status: 'queued',
        createdAt: `2026-12-${String(id).padStart(2, '0')}T00:00:00Z`,
        ...overrides,
    };
}

function activeIds(
    downloads: readonly DownloadItem[],
    options: { filter?: string; searchTerm?: string } = {}
): number[] {
    return buildDownloadManagerViewModel({
        downloads,
        playlists: [{ _id: 'playlist-a', title: 'Main Source' }],
        filter: options.filter ?? 'all',
        searchTerm: options.searchTerm,
    }).active.map(({ item }) => item.id);
}

describe('« En cours » in the queue order (4-22)', () => {
    it('lists the waiting ones by their place, whatever their date', () => {
        expect(
            activeIds([
                download(1, { queuePosition: 3 }),
                download(2, { queuePosition: 1, status: 'paused' }),
                download(3, { queuePosition: 2 }),
            ])
        ).toEqual([2, 3, 1]);
    });

    it('puts the running one first, even placed later', () => {
        expect(
            activeIds([
                download(1, { queuePosition: 1 }),
                download(2, { queuePosition: 2 }),
                download(3, { queuePosition: 3, status: 'downloading' }),
            ])
        ).toEqual([3, 1, 2]);
    });

    it('keeps the rows older than the order first, by date added, as Electron starts them', () => {
        expect(
            activeIds([
                download(5, { queuePosition: 1 }),
                download(4, { queuePosition: null }),
                download(1, { queuePosition: null }),
                download(3, {}),
            ])
        ).toEqual([1, 3, 4, 5]);
    });

    it('a filtered list keeps the same order', () => {
        expect(
            activeIds(
                [
                    download(1, { queuePosition: 2, title: 'Night film' }),
                    download(2, { queuePosition: 1, title: 'Day show' }),
                    download(3, { queuePosition: 3, title: 'Rain film' }),
                    download(4, { queuePosition: 0, title: 'Snow film' }),
                ],
                { searchTerm: 'film' }
            )
        ).toEqual([4, 1, 3]);
    });

    it('leaves « À revoir » and the library alone', () => {
        const model = buildDownloadManagerViewModel({
            downloads: [
                download(1, { queuePosition: 2, status: 'failed' }),
                download(2, { queuePosition: 1, status: 'canceled' }),
            ],
            playlists: [{ _id: 'playlist-a', title: 'Main Source' }],
            filter: 'all',
        });
        // By date, as before 4-22.
        expect(model.attention.map(({ item }) => item.id)).toEqual([1, 2]);
    });
});
