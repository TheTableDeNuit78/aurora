import { TestBed } from '@angular/core/testing';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { XtreamServerMirrorsService } from './xtream-server-mirrors.service';

const account = {
    _id: 'xc-1',
    title: 'Fournisseur',
    serverUrl: 'http://main.example:8080/',
    username: 'hugo',
    password: 'secret',
    backupServerUrls: [
        'http://backup-1.example:8080',
        'http://main.example:8080',
        'http://backup-2.example',
    ],
} as PlaylistMeta;

describe('XtreamServerMirrorsService', () => {
    let store: MockStore;
    let mirrors: XtreamServerMirrorsService;
    const key = { serverUrl: 'http://main.example:8080', username: 'hugo' };

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [provideMockStore()] });
        store = TestBed.inject(MockStore);
        store.overrideSelector(selectAllPlaylistsMeta, [account]);
        mirrors = TestBed.inject(XtreamServerMirrorsService);
    });

    it("gives the account's backups, without the principal", () => {
        expect(mirrors.backupsFor(key)).toEqual([
            'http://backup-1.example:8080',
            'http://backup-2.example',
        ]);
    });

    it('finds no backups for another user on the same server, nor for a Stalker portal', () => {
        expect(mirrors.backupsFor({ ...key, username: 'other' })).toEqual([]);
        store.overrideSelector(selectAllPlaylistsMeta, [
            { ...account, portalUrl: 'http://main.example:8080/c' },
        ]);
        store.refreshState();
        expect(mirrors.backupsFor(key)).toEqual([]);
    });

    it('answers on the principal until a backup has served, then on that backup', () => {
        expect(mirrors.activeServer(key)).toBe('http://main.example:8080');
        expect(mirrors.isOnBackup(key)).toBe(false);

        mirrors.noteServedBy(key, 'http://main.example:8080');
        expect(mirrors.isOnBackup(key)).toBe(false);

        mirrors.noteServedBy(key, 'http://backup-2.example/');
        expect(mirrors.activeServer(key)).toBe('http://backup-2.example');
        expect(mirrors.isOnBackup(key)).toBe(true);
        expect(mirrors.isOnBackup({ ...key, username: 'other' })).toBe(false);
        expect(
            mirrors.activeServer({
                ...key,
                serverUrl: 'HTTP://MAIN.example:8080/',
            })
        ).toBe('http://backup-2.example');

        mirrors.noteServedBy(key, undefined);
        expect(mirrors.activeServer(key)).toBe('http://main.example:8080');
        expect(mirrors.isOnBackup(key)).toBe(false);
    });

    it('keeps each account apart', () => {
        mirrors.noteServedBy(key, 'http://backup-1.example:8080');
        expect(mirrors.activeServer({ ...key, username: 'other' })).toBe(
            'http://main.example:8080'
        );
    });

    it('works without a store (the PWA tests), with no backups', () => {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({});
        const bare = TestBed.inject(XtreamServerMirrorsService);
        expect(bare.backupsFor(key)).toEqual([]);
        expect(bare.activeServer(key)).toBe('http://main.example:8080');
    });
});
