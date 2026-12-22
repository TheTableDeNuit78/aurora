import type { DownloadItem } from '@iptvnator/services';
import { accountFullSheet, downloadsPulling } from './account-full';

function download(
    id: number,
    playlistId: string,
    status: DownloadItem['status'],
    posterUrl?: string
): DownloadItem {
    return {
        id,
        playlistId,
        xtreamId: id,
        contentType: 'vod',
        title: `Film ${id}`,
        url: `http://x.example/movie/u/p/${id}.mp4`,
        status,
        posterUrl,
    };
}

const NONE = { player: false, pulling: [], recentlyReleased: 0 };

describe('the « Compte plein » sheet (compte-plein.html, Hugo 17 Nov 2026 13:22)', () => {
    it('keeps only the downloads pulling from this account now', () => {
        const all = [
            download(1, 'a', 'downloading'),
            download(2, 'a', 'completed'),
            download(3, 'a', 'queued'),
            download(4, 'b', 'downloading'),
        ];
        expect(downloadsPulling(all, 'a').map((item) => item.id)).toEqual([1]);
    });

    it('starts at once when a place is free, the plan says nothing, or the provider gave nothing', () => {
        expect(
            accountFullSheet({ active_cons: '0', max_connections: '1' }, NONE)
        ).toBeNull();
        expect(
            accountFullSheet({ active_cons: '3', max_connections: '0' }, NONE)
        ).toBeNull();
        expect(accountFullSheet(null, NONE)).toBeNull();
        expect(accountFullSheet(undefined, NONE)).toBeNull();
    });

    it('says « un autre appareil » when someone else holds the only place', () => {
        expect(
            accountFullSheet({ active_cons: '1', max_connections: '1' }, NONE)
        ).toEqual({ kind: 'other-device' });
    });

    it('names the download that holds a place, with its small image', () => {
        const pulling = [
            download(7, 'a', 'downloading', ' http://img.example/7.jpg '),
        ];
        // Two places: the download, and another device.
        expect(
            accountFullSheet(
                { active_cons: '2', max_connections: '2' },
                { ...NONE, pulling }
            )
        ).toEqual({
            kind: 'download',
            title: 'Film 7',
            image: 'http://img.example/7.jpg',
        });
        expect(
            accountFullSheet(
                { active_cons: '2', max_connections: '2' },
                { ...NONE, pulling: [download(8, 'a', 'downloading')] }
            )
        ).toEqual({ kind: 'download', title: 'Film 8', image: null });
    });

    it('never stops a start when only this app holds the places', () => {
        // The download alone: nobody else, nothing to warn about.
        expect(
            accountFullSheet(
                { active_cons: '1', max_connections: '1' },
                { ...NONE, pulling: [download(7, 'a', 'downloading')] }
            )
        ).toBeNull();
        // The player gives its place to the new title.
        expect(
            accountFullSheet(
                { active_cons: '1', max_connections: '1' },
                { ...NONE, player: true }
            )
        ).toBeNull();
        // The film just closed is still counted by the provider: not someone else.
        expect(
            accountFullSheet(
                { active_cons: '1', max_connections: '1' },
                { ...NONE, recentlyReleased: 1 }
            )
        ).toBeNull();
    });
});
