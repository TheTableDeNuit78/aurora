import { TestBed } from '@angular/core/testing';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { TranslateService } from '@ngx-translate/core';
import {
    PlaylistActions,
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { LazySnackBar, XtreamDailyRefreshService } from '@iptvnator/services';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { runXtreamDailyUpdate } from './xtream-daily-update-runtime';

const accounts = [
    { _id: 'a', title: 'Compte A' },
    { _id: 'fresh', title: 'Compte du jour' },
    { _id: 'b', title: 'Compte B' },
] as PlaylistMeta[];

function done(updateDate: number | undefined, shrunk: string[] = []) {
    return {
        status: 'done' as const,
        outcome: { types: [] },
        ...(updateDate === undefined ? {} : { updateDate }),
        shrunk,
        changed: false,
    };
}

describe('runXtreamDailyUpdate (R5, C207 b)', () => {
    let store: MockStore;
    let refresh: { isDue: jest.Mock; updateAccount: jest.Mock };
    let snackBar: { open: jest.Mock };
    let warn: jest.SpyInstance;

    function setUp(loaded: boolean) {
        refresh = {
            isDue: jest.fn(
                (playlist: PlaylistMeta) => playlist._id !== 'fresh'
            ),
            updateAccount: jest.fn(),
        };
        snackBar = { open: jest.fn().mockResolvedValue(null) };
        TestBed.configureTestingModule({
            providers: [
                provideMockStore({
                    selectors: [
                        { selector: selectPlaylistsLoadingFlag, value: loaded },
                        { selector: selectAllPlaylistsMeta, value: accounts },
                    ],
                }),
                { provide: XtreamDailyRefreshService, useValue: refresh },
                { provide: LazySnackBar, useValue: snackBar },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string, params: { name: string }) =>
                            `${key}|${params.name}`,
                    },
                },
            ],
        });
        store = TestBed.inject(MockStore);
        jest.spyOn(store, 'dispatch');
    }

    beforeEach(() => {
        warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
        warn.mockRestore();
        TestBed.resetTestingModule();
    });

    it('updates the accounts due, one at a time; the store follows the day without writing it again', async () => {
        setUp(true);
        let finishA: (value: unknown) => void = () => undefined;
        refresh.updateAccount
            .mockReturnValueOnce(
                new Promise((resolve) => {
                    finishA = resolve;
                })
            )
            .mockResolvedValueOnce(done(undefined, ['movie']));

        const running = TestBed.runInInjectionContext(runXtreamDailyUpdate);
        await new Promise((resolve) => setTimeout(resolve, 0));
        // B waits for A.
        expect(refresh.updateAccount).toHaveBeenCalledTimes(1);
        finishA(done(1234));
        await running;

        expect(
            refresh.updateAccount.mock.calls.map(([playlist]) => playlist._id)
        ).toEqual(['a', 'b']);
        expect(store.dispatch).toHaveBeenCalledTimes(1);
        expect(store.dispatch).toHaveBeenCalledWith(
            PlaylistActions.updatePlaylistMeta({
                playlist: { _id: 'a', updateDate: 1234 } as PlaylistMeta,
                persist: false,
            })
        );
        // B's list was much shorter: kept, and said.
        expect(snackBar.open).toHaveBeenCalledTimes(1);
        expect(snackBar.open.mock.calls[0][0]).toBe(
            'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.SHRUNK|Compte B'
        );
        // C221 c: the day's update stays prudent — no « Appliquer quand même ».
        expect(snackBar.open.mock.calls[0][1]).toBeUndefined();
        expect(
            refresh.updateAccount.mock.calls.every((call) => call.length === 1)
        ).toBe(true);
    });

    it('an account that fails does not stop the next, and its error message is never logged', async () => {
        setUp(true);
        refresh.updateAccount
            .mockRejectedValueOnce(
                new TypeError('http://user:secret@host/player_api.php')
            )
            .mockResolvedValueOnce(done(99));

        await TestBed.runInInjectionContext(runXtreamDailyUpdate);

        expect(refresh.updateAccount).toHaveBeenCalledTimes(2);
        expect(store.dispatch).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(warn.mock.calls)).not.toContain('secret');
        expect(warn.mock.calls[0]).toContain('TypeError');
    });

    it('waits for the sources to be loaded', async () => {
        setUp(false);
        refresh.updateAccount.mockResolvedValue(done(5));
        const running = TestBed.runInInjectionContext(runXtreamDailyUpdate);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(refresh.updateAccount).not.toHaveBeenCalled();

        store.overrideSelector(selectPlaylistsLoadingFlag, true);
        store.refreshState();
        await running;
        expect(refresh.updateAccount).toHaveBeenCalledTimes(2);
    });
});
