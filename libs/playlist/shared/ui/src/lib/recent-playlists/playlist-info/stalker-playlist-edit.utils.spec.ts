import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { normalizePlaylistConnectionMeta } from './stalker-playlist-edit.utils';

const xtream = {
    _id: 'xc',
    title: 'Fournisseur',
    serverUrl: 'http://main.example:8080',
    username: 'demo',
    password: 'secret',
    backupServerUrls: ['http://old-backup.example'],
} as PlaylistMeta;

describe('normalizePlaylistConnectionMeta — backup addresses (C96-2 B)', () => {
    it('turns the typed backups into a clean list, without the principal', () => {
        const saved = normalizePlaylistConnectionMeta(
            {
                ...xtream,
                serverUrl: ' http://main.example:8080/player_api.php ',
                backupServerUrlsText:
                    'backup-1.example:8080\nhttp://main.example:8080, https://backup-2.example/',
            } as PlaylistMeta,
            xtream
        );
        expect(saved.backupServerUrls).toEqual([
            'http://backup-1.example:8080',
            'https://backup-2.example',
        ]);
        expect(saved).not.toHaveProperty('backupServerUrlsText');
    });

    it('clears them when the field is emptied', () => {
        const saved = normalizePlaylistConnectionMeta(
            { ...xtream, backupServerUrlsText: '  ' } as PlaylistMeta,
            xtream
        );
        expect(saved.backupServerUrls).toEqual([]);
    });

    it('keeps the saved ones when the form has no such field', () => {
        const saved = normalizePlaylistConnectionMeta(
            { ...xtream, title: 'Renommé' },
            xtream
        );
        expect(saved.backupServerUrls).toEqual(['http://old-backup.example']);
    });

    it('never gives backups to an M3U playlist or a Stalker portal', () => {
        const m3u = { _id: 'm3u', title: 'Liste', url: 'http://x/list.m3u' };
        const savedM3u = normalizePlaylistConnectionMeta(
            {
                ...m3u,
                backupServerUrlsText: 'b.example',
            } as unknown as PlaylistMeta,
            m3u as unknown as PlaylistMeta
        );
        expect(savedM3u).not.toHaveProperty('backupServerUrls');
        expect(savedM3u).not.toHaveProperty('backupServerUrlsText');

        const stalker = {
            _id: 'st',
            title: 'Portail',
            portalUrl: 'http://portal.example/c',
            macAddress: '00:1A:79:00:00:01',
        } as PlaylistMeta;
        const savedStalker = normalizePlaylistConnectionMeta(
            { ...stalker, backupServerUrlsText: 'b.example' } as PlaylistMeta,
            stalker
        );
        expect(savedStalker).not.toHaveProperty('backupServerUrls');
    });
});
