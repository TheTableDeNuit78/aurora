import { TestBed } from '@angular/core/testing';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    XtreamApiService,
    XtreamServerMirrorsService,
} from '@iptvnator/portal/xtream/data-access';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    XtreamStreamFailoverService,
    streamBuiltOn,
} from './xtream-stream-failover.service';

// C96-2 B, the playback step: a channel that stops on the network starts
// again on the address of the account that answers.

const MAIN = 'http://main.example:8080';
const BACKUP = 'http://backup.example:8080';
const account = {
    serverUrl: `${MAIN}/`,
    username: 'hugo',
    password: 'secret',
};
const meta = {
    _id: 'xc-1',
    title: 'Fournisseur',
    ...account,
    backupServerUrls: [BACKUP],
} as PlaylistMeta;
const onMain = `${MAIN}/live/hugo/secret/7.ts`;
const onBackup = `${BACKUP}/live/hugo/secret/7.ts`;

describe('XtreamStreamFailoverService', () => {
    let store: MockStore;
    let mirrors: XtreamServerMirrorsService;
    let failover: XtreamStreamFailoverService;
    /** Who answers the account check, as `sendRequest` notes it. */
    let answeredBy: string | null;
    const getAccountInfo = jest.fn(async () => {
        // The provider answers later, as `sendRequest` does: a second failure
        // meanwhile still sees the old address active.
        await Promise.resolve();
        if (!answeredBy) throw new Error('no address answers');
        mirrors.noteServedBy(account, answeredBy);
        return { user_info: {} };
    });

    beforeEach(() => {
        answeredBy = MAIN;
        getAccountInfo.mockClear();
        TestBed.configureTestingModule({
            providers: [
                provideMockStore(),
                { provide: XtreamApiService, useValue: { getAccountInfo } },
            ],
        });
        store = TestBed.inject(MockStore);
        store.overrideSelector(selectAllPlaylistsMeta, [meta]);
        mirrors = TestBed.inject(XtreamServerMirrorsService);
        failover = TestBed.inject(XtreamStreamFailoverService);
    });

    it('asks nothing for an account without backups', async () => {
        store.overrideSelector(selectAllPlaylistsMeta, [
            { ...meta, backupServerUrls: undefined },
        ]);
        store.refreshState();

        await expect(failover.moveOn(account, onMain)).resolves.toBe(false);
        expect(getAccountInfo).not.toHaveBeenCalled();
    });

    it('starts the stream again when a backup answers for the account', async () => {
        answeredBy = BACKUP;

        await expect(failover.moveOn(account, onMain)).resolves.toBe(true);
        expect(getAccountInfo).toHaveBeenCalledWith(account, {
            suppressErrorLog: true,
        });
        expect(mirrors.activeServer(account)).toBe(BACKUP);
    });

    // A background check: when every address is down, the two account forms
    // the app does not treat as background (no action, get_profile) opened
    // « Xtream request failed » over the stopped stream (#31, 21 Nov 2026 —
    // the cause the fenêtre 4 found behind sources.e2e.ts:59).
    it('checks the account in the background, without an error toast', async () => {
        answeredBy = null;

        await failover.moveOn(account, onMain);

        expect(getAccountInfo).toHaveBeenCalledTimes(1);
        expect(getAccountInfo).toHaveBeenCalledWith(account, {
            suppressErrorLog: true,
        });
    });

    it('leaves the stream alone when its own address still answers', async () => {
        await expect(failover.moveOn(account, onMain)).resolves.toBe(false);
        expect(mirrors.activeServer(account)).toBe(MAIN);
    });

    it('leaves the stream alone when no address answers', async () => {
        answeredBy = null;

        await expect(failover.moveOn(account, onMain)).resolves.toBe(false);
        expect(mirrors.activeServer(account)).toBe(MAIN);
    });

    it('goes back to the principal when the backup stops and the principal answers again', async () => {
        mirrors.noteServedBy(account, BACKUP);

        await expect(failover.moveOn(account, onBackup)).resolves.toBe(true);
        expect(mirrors.activeServer(account)).toBe(MAIN);
    });

    it('starts again at once a stream built before the account moved', async () => {
        mirrors.noteServedBy(account, BACKUP);

        await expect(failover.moveOn(account, onMain)).resolves.toBe(true);
        expect(getAccountInfo).not.toHaveBeenCalled();
    });

    it('never moves a stream that is on none of the account’s addresses', async () => {
        await expect(
            failover.moveOn(account, 'http://cdn.example/live/7.ts')
        ).resolves.toBe(false);
        expect(getAccountInfo).not.toHaveBeenCalled();
    });

    it('asks the account once for two streams that fail together', async () => {
        answeredBy = BACKUP;

        const answers = await Promise.all([
            failover.moveOn(account, onMain),
            failover.moveOn(account, onMain),
        ]);

        expect(answers).toEqual([true, true]);
        expect(getAccountInfo).toHaveBeenCalledTimes(1);
    });

    it('asks again on the next failure, once the first check is over', async () => {
        await failover.moveOn(account, onMain);
        await failover.moveOn(account, onMain);

        expect(getAccountInfo).toHaveBeenCalledTimes(2);
    });
});

describe('streamBuiltOn', () => {
    it('matches the origin and the path of the server', () => {
        expect(streamBuiltOn(onMain, MAIN)).toBe(true);
        expect(streamBuiltOn(onMain, `${MAIN}/`)).toBe(true);
        expect(streamBuiltOn(onMain, BACKUP)).toBe(false);
        expect(
            streamBuiltOn(
                'http://h.example/xc/live/1.ts',
                'http://h.example/xc'
            )
        ).toBe(true);
        expect(
            streamBuiltOn(
                'http://h.example/xcx/live/1.ts',
                'http://h.example/xc'
            )
        ).toBe(false);
        expect(streamBuiltOn('not a url', MAIN)).toBe(false);
    });
});
