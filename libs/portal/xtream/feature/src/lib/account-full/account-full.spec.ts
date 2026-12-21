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

    // 4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1 (C560 point 1 B, Hugo, 16 Dec
    // 2026 at 16:38: « 5 oui »).
    it('says « ton téléphone » when Hugo’s phone holds every place someone else holds', () => {
        expect(
            accountFullSheet(
                { active_cons: '1', max_connections: '1' },
                { ...NONE, phone: 1 }
            )
        ).toEqual({ kind: 'phone' });
        // Two places, both the phone's.
        expect(
            accountFullSheet(
                { active_cons: '2', max_connections: '2' },
                { ...NONE, phone: 2 }
            )
        ).toEqual({ kind: 'phone' });
    });

    it('keeps « un autre appareil » while a stranger holds a place too', () => {
        // Two places: the phone, and someone else.
        expect(
            accountFullSheet(
                { active_cons: '2', max_connections: '2' },
                { ...NONE, phone: 1 }
            )
        ).toEqual({ kind: 'other-device' });
        // The phone reads nothing here.
        expect(
            accountFullSheet(
                { active_cons: '1', max_connections: '1' },
                { ...NONE, phone: 0 }
            )
        ).toEqual({ kind: 'other-device' });
    });

    // 2/2: on the phone, the other way.
    it('says « ton PC » on the phone when what its PC reads holds every place someone else holds', () => {
        expect(
            accountFullSheet(
                { active_cons: '1', max_connections: '1' },
                { ...NONE, pc: 1 }
            )
        ).toEqual({ kind: 'pc' });
        // A stranger too, or another phone of his besides the PC: no device
        // of his is named for the other.
        expect(
            accountFullSheet(
                { active_cons: '2', max_connections: '2' },
                { ...NONE, pc: 1 }
            )
        ).toEqual({ kind: 'other-device' });
        expect(
            accountFullSheet(
                { active_cons: '2', max_connections: '2' },
                { ...NONE, pc: 1, phone: 1 }
            )
        ).toEqual({ kind: 'other-device' });
    });

    it('still names this app’s download first, the phone holding the other place', () => {
        expect(
            accountFullSheet(
                { active_cons: '2', max_connections: '2' },
                {
                    ...NONE,
                    pulling: [download(5, 'a', 'downloading')],
                    phone: 1,
                }
            )
        ).toEqual({ kind: 'download', title: 'Film 5', image: null });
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
