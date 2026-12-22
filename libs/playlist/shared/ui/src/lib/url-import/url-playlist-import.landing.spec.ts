import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { DataService } from '@iptvnator/services';
import { Playlist } from '@iptvnator/shared/interfaces';
import { createUrlPlaylistImport } from './url-playlist-import';

/**
 * C353 a: only the welcome marks its URL import, so that its list opens the
 * Accueil. Without the option (the add dialog), the import sends exactly the
 * action it sent before: no field more, not even an undefined one.
 */
describe('URL playlist import landing (C353 a)', () => {
    const draft = { playlistUrl: 'https://fixture.example/list.m3u' };
    const fetched = {
        _id: 'list',
        title: 'list',
        filename: 'list',
        playlist: { items: [] },
        favorites: [],
    } as unknown as Playlist;
    let fetchPlaylistDefinition: jest.Mock;
    let dispatch: jest.Mock;

    beforeEach(() => {
        fetchPlaylistDefinition = jest.fn().mockResolvedValue(fetched);
        dispatch = jest.fn();
        TestBed.configureTestingModule({
            providers: [
                { provide: Store, useValue: { dispatch } },
                {
                    provide: DataService,
                    useValue: {
                        fetchPlaylistDefinition,
                        playlistImportRecovery: jest.fn(),
                    },
                },
            ],
        });
    });

    it('sends the action of the add dialog unchanged without the option', async () => {
        const state = TestBed.runInInjectionContext(createUrlPlaylistImport);
        await state.submit(draft, jest.fn());
        expect(dispatch).toHaveBeenCalledTimes(1);
        const [action] = dispatch.mock.calls[0];
        expect(action).toStrictEqual(
            PlaylistActions.handleAddingPlaylistByUrl({
                isTemporary: false,
                playlist: fetched,
            })
        );
        expect(Object.keys(action).sort()).toEqual([
            'isTemporary',
            'playlist',
            'type',
        ]);
    });

    it('marks the welcome add, a retry after a failure included', async () => {
        fetchPlaylistDefinition.mockRejectedValueOnce({ status: 404 });
        const state = TestBed.runInInjectionContext(() =>
            createUrlPlaylistImport({ landing: 'dashboard' })
        );
        await state.submit(draft, jest.fn());
        expect(dispatch).not.toHaveBeenCalled();
        expect(state.errorKey()).toBe('HOME.URL_UPLOAD.ERROR_404');
        await state.submit(draft, jest.fn());
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(dispatch.mock.calls[0][0]).toStrictEqual(
            PlaylistActions.handleAddingPlaylistByUrl({
                isTemporary: false,
                playlist: fetched,
                landing: 'dashboard',
            })
        );
    });
});
