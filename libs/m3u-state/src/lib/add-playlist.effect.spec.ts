import { Injector, runInInjectionContext } from '@angular/core';
import { Router } from '@angular/router';
import { Actions } from '@ngrx/effects';
import { Store } from '@ngrx/store';
import { EpgService } from '@iptvnator/epg/data-access';
import {
    PlaylistsService,
    SettingsStore,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { Playlist } from '@iptvnator/shared/interfaces';
import { EMPTY, Subject } from 'rxjs';
import { PlaylistActions } from './actions';
import { PlaylistEffects } from './effects';

/**
 * `addPlaylist$` persists a playlist and then fetches its EPG and navigates to
 * it. Each action carries a different playlist, so a newer add must never
 * cancel an older one's write — which is exactly what the effect's original
 * `switchMap` did as soon as two playlists were added in quick succession
 * (the OS handing over several files at once).
 *
 * Package sub-path exports (`@angular/core/testing`, `@angular/material/*`)
 * do not resolve in this Jest target — the constraint the `libs/services`
 * specs already document. So there is no TestBed here: the effect is built in
 * a plain injection context, and the collaborators `addPlaylist$` never
 * touches resolve to empty stubs through a permissive parent injector rather
 * than being imported.
 */
describe('PlaylistEffects addPlaylist$', () => {
    let actions$: Subject<unknown>;
    let effects: PlaylistEffects;
    let writes: Map<string, Subject<Playlist>>;
    let navigated: string[];
    let dispatch: jest.Mock;
    let navigationCommands: unknown[][];
    let runtime: { supportsXtreamSqliteDataSource: boolean };

    const playlist = (id: string): Playlist =>
        ({
            _id: id,
            title: id,
            filename: id,
            playlist: { items: [] },
            favorites: [],
        }) as unknown as Playlist;

    function startWrite(id: string): Subject<Playlist> {
        const subject = new Subject<Playlist>();
        writes.set(id, subject);
        return subject;
    }

    function createEffects(): PlaylistEffects {
        // Anything `addPlaylist$` does not reach (snack bar, storage, store,
        // translations) resolves to an empty object rather than throwing.
        const permissiveParent = {
            get: () => ({}),
        } as unknown as Injector;

        const injector = Injector.create({
            parent: permissiveParent,
            providers: [
                { provide: Actions, useValue: new Actions(actions$) },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                // Sibling effects read the store while their fields
                // initialise, so this one needs a real observable.
                {
                    provide: Store,
                    useValue: { dispatch, select: () => EMPTY },
                },
                {
                    provide: PlaylistsService,
                    useValue: {
                        addPlaylist: (target: Playlist) =>
                            writes.get(target._id),
                    },
                },
                { provide: EpgService, useValue: { fetchEpg: jest.fn() } },
                {
                    provide: Router,
                    useValue: {
                        navigate: (commands: unknown[]) => {
                            navigated.push(String(commands.at(-1)));
                            navigationCommands.push(commands);
                            return Promise.resolve(true);
                        },
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: { getSettings: () => ({ epgUrl: [] }) },
                },
            ],
        });

        return runInInjectionContext(injector, () => new PlaylistEffects());
    }

    beforeEach(() => {
        actions$ = new Subject();
        writes = new Map();
        navigated = [];
        dispatch = jest.fn();
        navigationCommands = [];
        runtime = { supportsXtreamSqliteDataSource: false };
        effects = createEffects();
        effects.addPlaylist$.subscribe();
    });

    it.each<{ types: Playlist['xtreamContentTypes']; section: string }>([
        { types: ['live'], section: 'live' },
        { types: ['series'], section: 'series' },
        { types: ['series', 'live', 'movie'], section: 'vod' },
        { types: ['series', 'live'], section: 'live' },
    ])(
        'opens the selected desktop section after adding $types',
        ({ types, section }) => {
            runtime.supportsXtreamSqliteDataSource = true;
            const target = {
                ...playlist('xc'),
                serverUrl: 'https://example.invalid',
                xtreamContentTypes: types,
            };
            const write = startWrite('xc');
            actions$.next(PlaylistActions.addPlaylist({ playlist: target }));
            write.next(target);
            write.complete();
            expect(navigationCommands).toEqual([
                ['/workspace', 'xtreams', 'xc', section],
            ]);
        }
    );

    it('navigates to a playlist once its write completes', () => {
        const write = startWrite('solo');

        actions$.next(
            PlaylistActions.addPlaylist({ playlist: playlist('solo') })
        );
        write.next(playlist('solo'));
        write.complete();

        expect(navigated).toEqual(['solo']);
    });

    it('reloads accepted source metadata after an ordinary creation with the same ID', () => {
        const write = startWrite('solo');
        actions$.next(
            PlaylistActions.addPlaylist({ playlist: playlist('solo') })
        );
        write.next({
            ...playlist('solo'),
            sourceSyncRevision: '"1"',
            sourceSyncBase: {
                id: 'solo',
                title: 'solo',
                kind: 'xtream',
                serverUrl: 'https://panel.test',
                username: 'user',
                password: 'synthetic',
            },
        });
        write.complete();
        expect(dispatch).toHaveBeenCalledWith(
            PlaylistActions.loadSharedPlaylists()
        );
        expect(dispatch).not.toHaveBeenCalledWith(
            PlaylistActions.playlistRemovalCommitted({ playlistId: 'solo' })
        );
    });

    // The regression: under switchMap the second action unsubscribed the
    // first write, so 'first' never reached its navigation/EPG side effects.
    it('completes an in-flight add before starting the next one', () => {
        const firstWrite = startWrite('first');
        const secondWrite = startWrite('second');

        actions$.next(
            PlaylistActions.addPlaylist({ playlist: playlist('first') })
        );
        actions$.next(
            PlaylistActions.addPlaylist({ playlist: playlist('second') })
        );

        // The second add must not have started while the first is pending.
        expect(secondWrite.observed).toBe(false);

        firstWrite.next(playlist('first'));
        firstWrite.complete();

        expect(navigated).toEqual(['first']);
        expect(secondWrite.observed).toBe(true);

        secondWrite.next(playlist('second'));
        secondWrite.complete();

        expect(navigated).toEqual(['first', 'second']);
    });

    it('skips temporary playlists without touching storage', () => {
        const write = startWrite('temp');

        actions$.next(
            PlaylistActions.handleAddingPlaylistByUrl({
                playlist: playlist('temp'),
                isTemporary: true,
            })
        );

        expect(write.observed).toBe(false);
        expect(navigated).toEqual([]);
    });

    it('removes an optimistic source after a rejected server write and handles the next add', () => {
        const rejected = startWrite('rejected');
        actions$.next(
            PlaylistActions.addPlaylist({ playlist: playlist('rejected') })
        );
        rejected.error(new Error('SOURCE_SYNC.LOCKED'));
        expect(dispatch).toHaveBeenCalledWith(
            PlaylistActions.playlistRemovalCommitted({ playlistId: 'rejected' })
        );
        expect(navigated).toEqual([]);
        const next = startWrite('next');
        actions$.next(
            PlaylistActions.addPlaylist({ playlist: playlist('next') })
        );
        next.next(playlist('next'));
        next.complete();
        expect(navigated).toEqual(['next']);
    });

    it('uses the canonical source after server deduplication', () => {
        const write = startWrite('draft');
        actions$.next(
            PlaylistActions.addPlaylist({ playlist: playlist('draft') })
        );
        write.next(playlist('canonical'));
        write.complete();
        expect(navigated).toEqual(['canonical']);
        expect(dispatch).toHaveBeenCalledWith(
            PlaylistActions.playlistRemovalCommitted({ playlistId: 'draft' })
        );
        expect(dispatch).toHaveBeenCalledWith(
            PlaylistActions.loadSharedPlaylists()
        );
    });

    it('opens the Accueil after an account added from the welcome (C353 a)', () => {
        runtime.supportsXtreamSqliteDataSource = true;
        const target = {
            ...playlist('xc'),
            serverUrl: 'https://example.invalid',
            xtreamContentTypes: [
                'series',
                'live',
                'movie',
            ] as Playlist['xtreamContentTypes'],
        };
        const write = startWrite('xc');
        actions$.next(
            PlaylistActions.addPlaylist({
                playlist: target,
                landing: 'dashboard',
            })
        );
        write.next(target);
        write.complete();
        expect(navigationCommands).toEqual([['/workspace', 'dashboard']]);
        // The bar shows its tabs: it is the active account, as at launch.
        expect(dispatch).toHaveBeenCalledWith(
            PlaylistActions.setActivePlaylist({ playlistId: 'xc' })
        );
    });

    it('opens the Accueil after a list added from the welcome, and the next add jumps as before (C353 a)', () => {
        const first = startWrite('m3u');
        actions$.next(
            PlaylistActions.handleAddingPlaylistByUrl({
                isTemporary: false,
                playlist: playlist('m3u'),
                landing: 'dashboard',
            })
        );
        first.next(playlist('m3u'));
        first.complete();
        const second = startWrite('solo');
        actions$.next(
            PlaylistActions.addPlaylist({ playlist: playlist('solo') })
        );
        second.next(playlist('solo'));
        second.complete();
        expect(navigationCommands).toEqual([
            ['/workspace', 'dashboard'],
            ['/workspace', 'playlists', 'solo'],
        ]);
        // Only the welcome's add sets the active one; the jump's route does.
        const activations = dispatch.mock.calls.filter(
            ([action]) => action.type === PlaylistActions.setActivePlaylist.type
        );
        expect(activations).toEqual([
            [PlaylistActions.setActivePlaylist({ playlistId: 'm3u' })],
        ]);
    });

    it('keeps the Accueil for a welcome account the server already had (C353 a)', () => {
        const write = startWrite('draft');
        actions$.next(
            PlaylistActions.addPlaylist({
                playlist: {
                    ...playlist('draft'),
                    serverUrl: 'https://example.invalid',
                },
                landing: 'dashboard',
            })
        );
        write.next({
            ...playlist('canonical'),
            serverUrl: 'https://example.invalid',
        });
        write.complete();
        expect(navigationCommands).toEqual([['/workspace', 'dashboard']]);
        expect(dispatch).toHaveBeenCalledWith(
            PlaylistActions.playlistRemovalCommitted({ playlistId: 'draft' })
        );
        // The account the server kept is the active one, never the draft.
        expect(dispatch).toHaveBeenCalledWith(
            PlaylistActions.setActivePlaylist({ playlistId: 'canonical' })
        );
        expect(dispatch).not.toHaveBeenCalledWith(
            PlaylistActions.setActivePlaylist({ playlistId: 'draft' })
        );
    });

    it('opens no page when a welcome add fails to be written (C353 a)', () => {
        const rejected = startWrite('rejected');
        actions$.next(
            PlaylistActions.addPlaylist({
                playlist: playlist('rejected'),
                landing: 'dashboard',
            })
        );
        rejected.error(new Error('SOURCE_SYNC.LOCKED'));
        expect(navigationCommands).toEqual([]);
        expect(dispatch).toHaveBeenCalledWith(
            PlaylistActions.playlistRemovalCommitted({ playlistId: 'rejected' })
        );
        expect(dispatch).not.toHaveBeenCalledWith(
            PlaylistActions.setActivePlaylist({ playlistId: 'rejected' })
        );
    });
});
