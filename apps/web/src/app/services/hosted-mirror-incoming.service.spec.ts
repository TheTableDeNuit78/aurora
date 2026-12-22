import { EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { DataService, PlaylistStorageBackend } from '@iptvnator/services';
import type {
    HostedMirrorIncoming,
    HostedMirrorWatchedChanged,
    Playlist,
    SourceDefinition,
} from '@iptvnator/shared/interfaces';
import { applyHostedMirrorIncoming } from './hosted-mirror-apply';
import { HostedMirrorIncomingService } from './hosted-mirror-incoming.service';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const xtream = (id: string, title: string): SourceDefinition => ({
    id,
    kind: 'xtream',
    title,
    serverUrl: 'http://provider.example.test:8080',
    username: 'phone-user',
    password: 'phone-pass',
});

describe('the phone accounts written on the PC (T3, C245 b)', () => {
    let library: Map<string, Playlist>;
    let documents: {
        dbGetAppPlaylist: jest.Mock;
        dbUpsertAppPlaylist: jest.Mock;
    };
    let dispatch: jest.Mock;
    let documentStore: jest.Mock;
    let originalElectron: typeof window.electron | undefined;

    beforeEach(() => {
        originalElectron = window.electron;
        library = new Map();
        documents = {
            dbGetAppPlaylist: jest.fn(async (id: string) => {
                const playlist = library.get(id);
                return playlist ? { ...playlist } : null;
            }),
            dbUpsertAppPlaylist: jest.fn(async (playlist: Playlist) => {
                library.set(playlist._id, playlist);
                return { success: true, playlist };
            }),
        };
        dispatch = jest.fn();
        documentStore = jest.fn(() => documents);
        TestBed.configureTestingModule({
            providers: [
                { provide: Store, useValue: { dispatch } },
                { provide: DataService, useValue: {} },
                {
                    provide: PlaylistStorageBackend,
                    useValue: { documentStore },
                },
            ],
        });
    });

    afterEach(() => {
        window.electron = originalElectron as typeof window.electron;
        TestBed.resetTestingModule();
    });

    describe('applyHostedMirrorIncoming', () => {
        const apply = (sources: SourceDefinition[]) =>
            applyHostedMirrorIncoming(
                TestBed.inject(EnvironmentInjector),
                sources
            );

        it('adds an account added on the phone, under its id, and reads the library again', async () => {
            await expect(
                apply([xtream('phone-1', 'Du téléphone')])
            ).resolves.toEqual(['phone-1']);
            expect(library.get('phone-1')).toMatchObject({
                _id: 'phone-1',
                title: 'Du téléphone',
                serverUrl: 'http://provider.example.test:8080',
                username: 'phone-user',
                password: 'phone-pass',
            });
            expect(dispatch).toHaveBeenCalledWith(
                PlaylistActions.loadPlaylists()
            );
        });

        it("takes the phone's change and keeps the PC's own favourites and history", async () => {
            library.set('pc-1', {
                _id: 'pc-1',
                title: 'Mon compte',
                serverUrl: 'http://provider.example.test:8080',
                username: 'phone-user',
                password: 'phone-pass',
                favorites: ['42'],
                recentlyViewed: [{ id: '7' }],
            } as unknown as Playlist);
            await expect(
                apply([xtream('pc-1', 'Renommé sur le téléphone')])
            ).resolves.toEqual(['pc-1']);
            expect(library.get('pc-1')).toMatchObject({
                title: 'Renommé sur le téléphone',
                favorites: ['42'],
                recentlyViewed: [{ id: '7' }],
            });
        });

        it('leaves out an account the PC could not write, and reads nothing again when none was written', async () => {
            documents.dbUpsertAppPlaylist.mockResolvedValueOnce({
                success: false,
            });
            documents.dbUpsertAppPlaylist.mockRejectedValueOnce(
                new Error('synthetic write failure')
            );
            await expect(
                apply([xtream('a', 'A'), xtream('b', 'B')])
            ).resolves.toEqual([]);
            expect(dispatch).not.toHaveBeenCalled();
        });

        it('writes nothing without a document store', async () => {
            documentStore.mockReturnValue(null);
            await expect(apply([xtream('a', 'A')])).resolves.toEqual([]);
            expect(dispatch).not.toHaveBeenCalled();
        });
    });

    describe('HostedMirrorIncomingService', () => {
        let push: (incoming: HostedMirrorIncoming) => void;
        let bridge: {
            onHostedMirrorIncoming: jest.Mock;
            hostedMirrorApplied: jest.Mock;
        };

        beforeEach(() => {
            push = () => undefined;
            bridge = {
                onHostedMirrorIncoming: jest.fn((callback) => {
                    push = callback;
                    return () => undefined;
                }),
                hostedMirrorApplied: jest.fn().mockResolvedValue(undefined),
            };
            window.electron = bridge as unknown as typeof window.electron;
        });

        it('listens once, and answers each request with the ids written, in arrival order', async () => {
            const service = TestBed.inject(HostedMirrorIncomingService);
            service.start();
            service.start();
            expect(bridge.onHostedMirrorIncoming).toHaveBeenCalledTimes(1);
            push({ requestId: 'r1', sources: [xtream('phone-1', 'Un')] });
            push({ requestId: 'r2', sources: [xtream('phone-2', 'Deux')] });
            for (
                let i = 0;
                i < 20 && bridge.hostedMirrorApplied.mock.calls.length < 2;
                i++
            )
                await settle();
            expect(bridge.hostedMirrorApplied.mock.calls).toEqual([
                ['r1', ['phone-1']],
                ['r2', ['phone-2']],
            ]);
        });

        it('answers with nothing when the writing code fails to load', async () => {
            const service = TestBed.inject(HostedMirrorIncomingService);
            service.loadApply = () =>
                Promise.reject(new Error('synthetic chunk failure'));
            service.start();
            push({ requestId: 'r1', sources: [xtream('phone-1', 'Un')] });
            for (
                let i = 0;
                i < 20 && bridge.hostedMirrorApplied.mock.calls.length < 1;
                i++
            )
                await settle();
            expect(bridge.hostedMirrorApplied).toHaveBeenCalledWith('r1', []);
        });

        it('does nothing without the bridge (the PWA)', () => {
            window.electron = undefined as unknown as typeof window.electron;
            const service = TestBed.inject(HostedMirrorIncomingService);
            expect(() => service.start()).not.toThrow();
        });

        it('T3 step 3: what came from the phone reloads what shows it — only that', () => {
            let notify: (changed: HostedMirrorWatchedChanged) => void = () =>
                undefined;
            const withWatched = {
                ...bridge,
                onHostedMirrorWatchedChanged: jest.fn((callback) => {
                    notify = callback;
                    return () => undefined;
                }),
            };
            window.electron = withWatched as unknown as typeof window.electron;
            const seen: string[] = [];
            const names = [
                'iptvnator-favorites-changed',
                'iptvnator-history-changed',
                'iptvnator-activity-changed',
            ];
            const listeners = names.map((name) => {
                const listener = () => seen.push(name);
                window.addEventListener(name, listener);
                return () => window.removeEventListener(name, listener);
            });
            try {
                TestBed.inject(HostedMirrorIncomingService).start();
                expect(
                    withWatched.onHostedMirrorWatchedChanged
                ).toHaveBeenCalledTimes(1);
                notify({ favorites: true, history: false, positions: false });
                expect(seen).toEqual(['iptvnator-favorites-changed']);
                seen.length = 0;
                notify({ favorites: false, history: true, positions: true });
                expect(seen).toEqual([
                    'iptvnator-history-changed',
                    'iptvnator-activity-changed',
                ]);
            } finally {
                for (const remove of listeners) remove();
            }
        });
    });
});
