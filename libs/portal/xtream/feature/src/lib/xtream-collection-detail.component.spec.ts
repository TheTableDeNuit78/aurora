import { signal } from '@angular/core';
import {
    ComponentFixture,
    TestBed,
    fakeAsync,
    flushMicrotasks,
} from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import {
    XtreamPlaylistData,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { PlaylistsService } from '@iptvnator/services';
import { Playlist, PlaylistMeta } from '@iptvnator/shared/interfaces';
import { Subject, firstValueFrom, of, throwError } from 'rxjs';
import { SerialDetailsComponent } from './serial-details/serial-details.component';
import { XTREAM_SERIES_RESUME_TARGET } from './serial-details/serial-details-resume-target.token';
import { XtreamCollectionDetailComponent } from './xtream-collection-detail.component';

describe('XtreamCollectionDetailComponent', () => {
    let fixture: ComponentFixture<XtreamCollectionDetailComponent>;
    let playlistId: ReturnType<typeof signal<string>>;
    let currentPlaylist: ReturnType<typeof signal<XtreamPlaylistData | null>>;
    let selectedContentType: ReturnType<
        typeof signal<'live' | 'vod' | 'series'>
    >;
    let selectedCategoryId: ReturnType<typeof signal<number | null>>;
    let selectedItem: ReturnType<typeof signal<unknown>>;
    let isLoadingDetails: ReturnType<typeof signal<boolean>>;
    let detailsError: ReturnType<typeof signal<string | null>>;
    let detailsErrorStatus: ReturnType<typeof signal<number | null>>;
    let detailsErrorCode: ReturnType<typeof signal<string | null>>;
    /** The accounts the app holds in memory: none, unless a test says so. */
    let accounts: ReturnType<typeof signal<PlaylistMeta[]>>;
    let cancelDetailsRequest: jest.Mock;
    let routerNavigate: jest.Mock;

    const seriesItem: UnifiedCollectionItem = {
        uid: 'xtream::xtream-1::series:103',
        name: 'Series One',
        contentType: 'series',
        sourceType: 'xtream',
        playlistId: 'xtream-1',
        playlistName: 'Xtream Portal',
        xtreamId: 103,
        categoryId: 3,
    };
    const detailPlaylist = {
        _id: 'xtream-1',
        title: 'Xtream Portal',
        serverUrl: 'http://xtream.example',
        username: 'user',
        password: 'pass',
    } as Playlist;

    beforeEach(async () => {
        playlistId = signal('original-playlist');
        currentPlaylist = signal<XtreamPlaylistData | null>({
            id: 'original-playlist',
            name: 'Original Portal',
            type: 'xtream',
            serverUrl: 'http://original.example',
            username: 'original-user',
            password: 'original-pass',
        });
        selectedContentType = signal<'live' | 'vod' | 'series'>('vod');
        selectedCategoryId = signal<number | null>(null);
        selectedItem = signal<unknown>(null);
        isLoadingDetails = signal(false);
        detailsError = signal<string | null>(null);
        detailsErrorStatus = signal<number | null>(null);
        detailsErrorCode = signal<string | null>(null);
        accounts = signal<PlaylistMeta[]>([]);
        cancelDetailsRequest = jest.fn();
        routerNavigate = jest.fn().mockResolvedValue(true);

        await TestBed.configureTestingModule({
            imports: [XtreamCollectionDetailComponent],
            providers: [
                {
                    provide: XtreamStore,
                    useValue: {
                        playlistId,
                        currentPlaylist,
                        selectedContentType,
                        selectedCategoryId,
                        selectedItem,
                        isLoadingDetails,
                        detailsError,
                        detailsErrorStatus,
                        detailsErrorCode,
                        cancelDetailsRequest,
                        setPlaylistId: jest.fn((value: string) =>
                            playlistId.set(value)
                        ),
                        setCurrentPlaylist: jest.fn(
                            (value: XtreamPlaylistData | null) =>
                                currentPlaylist.set(value)
                        ),
                        setSelectedContentType: jest.fn(
                            (value: 'live' | 'vod' | 'series') =>
                                selectedContentType.set(value)
                        ),
                        setSelectedCategory: jest.fn((value: number | null) =>
                            selectedCategoryId.set(value)
                        ),
                        setSelectedItem: jest.fn((value: unknown) =>
                            selectedItem.set(value)
                        ),
                        setIsLoadingDetails: jest.fn((value: boolean) =>
                            isLoadingDetails.set(value)
                        ),
                        setDetailsError: jest.fn(
                            (
                                value: string | null,
                                failure?: {
                                    status?: unknown;
                                    code?: unknown;
                                } | null
                            ) => {
                                detailsError.set(value);
                                detailsErrorStatus.set(
                                    (failure?.status as number | null) ?? null
                                );
                                detailsErrorCode.set(
                                    (failure?.code as string | null) ?? null
                                );
                            }
                        ),
                    },
                },
                {
                    provide: Store,
                    useValue: {
                        selectSignal: (selector: unknown) => {
                            expect(selector).toBe(selectAllPlaylistsMeta);
                            return accounts;
                        },
                    },
                },
                {
                    provide: Router,
                    useValue: {
                        navigate: routerNavigate,
                        url: '/workspace/global-recent',
                    },
                },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getPlaylistById: jest.fn(() => of(detailPlaylist)),
                    },
                },
            ],
        })
            .overrideComponent(XtreamCollectionDetailComponent, {
                set: {
                    template: '',
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(XtreamCollectionDetailComponent);
    });

    afterEach(() => {
        fixture?.destroy();
    });

    it.each(['movie', 'series'] as const)(
        'preserves the nested %s detail and selection across metadata polls',
        fakeAsync((contentType: 'movie' | 'series') => {
            const item = {
                ...seriesItem,
                contentType,
                name: 'Synthetic selected item',
            };
            fixture.componentRef.setInput('item', item);
            fixture.detectChanges();
            flushMicrotasks();
            const original = fixture.componentInstance.detailInjector();
            const selected = { id: 103, title: 'Synthetic loaded detail' };
            selectedItem.set(selected);
            fixture.componentRef.setInput('item', {
                ...item,
                name: 'Synthetic refreshed title',
                categoryId: 9,
                catalogDisabled: true,
            });
            fixture.detectChanges();
            flushMicrotasks();
            expect(
                fixture.componentInstance.detailInjector() === original
            ).toBe(true);
            expect(selectedItem()).toBe(selected);
        })
    );
    it('recreates the nested detail after a source connection edit', fakeAsync(() => {
        fixture.componentRef.setInput('item', seriesItem);
        fixture.detectChanges();
        flushMicrotasks();
        const original = fixture.componentInstance.detailInjector();
        jest.mocked(
            TestBed.inject(PlaylistsService).getPlaylistById
        ).mockReturnValue(
            of({ ...detailPlaylist, password: 'synthetic-new-password' })
        );
        fixture.componentRef.setInput('item', { ...seriesItem });
        fixture.detectChanges();
        flushMicrotasks();
        expect(fixture.componentInstance.detailInjector() === original).toBe(
            false
        );
        expect(currentPlaylist()?.password).toBe('synthetic-new-password');
    }));

    // 5-HISTORIQUE-FAVORIS-FICHE-GRISE-F3: the sheet waited for its account's
    // row, grey 40 to 50 ms, though the app already held that account.
    describe('with its account in memory', () => {
        let row: Subject<Playlist | undefined>;

        beforeEach(() => {
            accounts.set([
                { ...detailPlaylist, _id: 'xtream-2', password: 'other' },
                detailPlaylist,
            ]);
            row = new Subject();
            jest.mocked(
                TestBed.inject(PlaylistsService).getPlaylistById
            ).mockReturnValue(row as never);
        });

        function open(item: UnifiedCollectionItem = seriesItem) {
            fixture.componentRef.setInput('item', item);
            fixture.detectChanges();
            return fixture.componentInstance.detailInjector();
        }

        function answer(playlist: Playlist | undefined): void {
            row.next(playlist);
            row.complete();
            flushMicrotasks();
        }

        it('is built on the first image, and the row that says the same moves nothing', fakeAsync(() => {
            const sheet = open();

            expect(fixture.componentInstance.detailComponent()).toBe(
                SerialDetailsComponent
            );
            expect(sheet?.get(ActivatedRoute).snapshot.params).toEqual({
                categoryId: '3',
                serialId: '103',
            });
            expect(playlistId()).toBe('xtream-1');
            expect(currentPlaylist()?.password).toBe('pass');

            const loaded = { id: 103, title: 'Synthetic loaded detail' };
            selectedItem.set(loaded);
            answer({ ...detailPlaylist });

            expect(fixture.componentInstance.detailInjector()).toBe(sheet);
            expect(selectedItem()).toBe(loaded);
        }));

        it('is built anew when the row names another connection, and a refreshed list keeps that one', fakeAsync(() => {
            const sheet = open();
            answer({ ...detailPlaylist, password: 'synthetic-new-password' });

            const renewed = fixture.componentInstance.detailInjector();
            expect(renewed).not.toBe(sheet);
            expect(currentPlaylist()?.password).toBe('synthetic-new-password');

            row = new Subject();
            jest.mocked(
                TestBed.inject(PlaylistsService).getPlaylistById
            ).mockReturnValue(row as never);
            expect(open({ ...seriesItem, name: 'Refreshed' })).toBe(renewed);
            expect(currentPlaylist()?.password).toBe('synthetic-new-password');
        }));

        it('stays when its row cannot be read', fakeAsync(() => {
            jest.mocked(
                TestBed.inject(PlaylistsService).getPlaylistById
            ).mockReturnValue(throwError(() => new Error('busy')) as never);
            const sheet = open();
            flushMicrotasks();

            expect(sheet).not.toBeNull();
            expect(fixture.componentInstance.detailInjector()).toBe(sheet);
        }));

        it('waits for the row when the one in memory cannot connect', fakeAsync(() => {
            accounts.set([{ ...detailPlaylist, password: undefined }]);

            expect(open()).toBeNull();
            answer(detailPlaylist);
            expect(fixture.componentInstance.detailInjector()).not.toBeNull();
        }));
    });

    it('opens Xtream series favorites with the serial detail route context', async () => {
        const seriesResume = {
            seriesXtreamId: 103,
            contentXtreamId: 2001,
            seasonNumber: 2,
            episodeNumber: 1,
        };
        fixture.componentRef.setInput('item', seriesItem);
        fixture.componentRef.setInput('seriesResume', seriesResume);

        fixture.detectChanges();
        await fixture.whenStable();
        await Promise.resolve();
        fixture.detectChanges();

        expect(selectedContentType()).toBe('series');
        expect(selectedCategoryId()).toBe(3);
        expect(fixture.componentInstance.detailComponent()).toBe(
            SerialDetailsComponent
        );
        const route = fixture.componentInstance
            .detailInjector()
            ?.get(ActivatedRoute);
        expect(route?.snapshot.params).toEqual({
            categoryId: '3',
            serialId: '103',
        });
        // Regression: the detail components consume route.params via
        // toSignal(), so the fake route must expose the observable too —
        // otherwise the inline detail crashes on construction.
        expect(route?.params).toBeDefined();
        if (!route) {
            throw new Error('expected an inline ActivatedRoute');
        }
        await expect(firstValueFrom(route.params)).resolves.toEqual({
            categoryId: '3',
            serialId: '103',
        });
        expect(
            fixture.componentInstance
                .detailInjector()
                ?.get(XTREAM_SERIES_RESUME_TARGET)()
        ).toEqual(seriesResume);
    });

    it('keeps the newer selection when an earlier playlist resolves last', fakeAsync(() => {
        const pendingPlaylist = new Subject<Playlist>();
        jest.spyOn(TestBed.inject(PlaylistsService), 'getPlaylistById')
            .mockReturnValueOnce(pendingPlaylist)
            .mockReturnValueOnce(of({ ...detailPlaylist, _id: 'xtream-2' }));
        fixture.componentRef.setInput('item', seriesItem);
        fixture.detectChanges();
        fixture.componentRef.setInput('item', {
            ...seriesItem,
            uid: 'xtream::xtream-2::series:203',
            playlistId: 'xtream-2',
            xtreamId: 203,
            categoryId: 6,
        } satisfies UnifiedCollectionItem);
        fixture.detectChanges();
        flushMicrotasks();
        const detailInjector = fixture.componentInstance.detailInjector();

        pendingPlaylist.next(detailPlaylist);
        flushMicrotasks();

        expect(playlistId()).toBe('xtream-2');
        expect(currentPlaylist()?.id).toBe('xtream-2');
        expect(selectedCategoryId()).toBe(6);
        expect(fixture.componentInstance.detailInjector()).toBe(detailInjector);
        expect(detailInjector?.get(ActivatedRoute).snapshot.params).toEqual({
            categoryId: '6',
            serialId: '203',
        });
    }));

    it('invalidates detail loading before restoring the underlying store', () => {
        fixture.componentInstance.ngOnDestroy();

        expect(cancelDetailsRequest).toHaveBeenCalledTimes(1);
    });

    it('puts back the account sheet’s failure with what it carried, for its line to say why (C487 C)', () => {
        fixture.destroy();
        detailsError.set('Failed to fetch');
        detailsErrorStatus.set(0);
        detailsErrorCode.set('ENOTFOUND');
        fixture = TestBed.createComponent(XtreamCollectionDetailComponent);
        detailsError.set(null);
        detailsErrorStatus.set(null);
        detailsErrorCode.set(null);

        fixture.componentInstance.ngOnDestroy();

        expect(detailsError()).toBe('Failed to fetch');
        expect(detailsErrorStatus()).toBe(0);
        expect(detailsErrorCode()).toBe('ENOTFOUND');
    });

    it('ignores a pending playlist load after the collection detail is destroyed', fakeAsync(() => {
        const pendingPlaylist = new Subject<Playlist>();
        jest.spyOn(
            TestBed.inject(PlaylistsService),
            'getPlaylistById'
        ).mockReturnValue(pendingPlaylist);
        fixture.componentRef.setInput('item', {
            uid: 'xtream::xtream-1::movie:99',
            name: 'Movie One',
            contentType: 'movie',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream Portal',
            xtreamId: 99,
            categoryId: 42,
        } satisfies UnifiedCollectionItem);
        fixture.detectChanges();

        fixture.destroy();
        const nextPlaylist: XtreamPlaylistData = {
            id: 'xtream-2',
            name: 'Next Portal',
            serverUrl: 'http://next.example',
            username: 'next-user',
            password: 'next-pass',
            type: 'xtream',
        };
        playlistId.set(nextPlaylist.id);
        currentPlaylist.set(nextPlaylist);
        selectedContentType.set('live');

        pendingPlaylist.next({
            _id: 'xtream-1',
            title: 'Xtream Portal',
            serverUrl: 'http://xtream.example',
            username: 'user',
            password: 'pass',
        } as Playlist);
        flushMicrotasks();

        expect(playlistId()).toBe('xtream-2');
        expect(currentPlaylist()).toBe(nextPlaylist);
        expect(selectedContentType()).toBe('live');
        expect(fixture.componentInstance.detailComponent()).toBeNull();
        expect(fixture.componentInstance.detailInjector()).toBeNull();
    }));

    it('hosts the sheet without « Open in <account> »: it never leaves for the account by itself (C152 c)', async () => {
        // Hugo, 27 Nov 2026 at 02:12 (C152 c): « je pense qu'il faudrait
        // supprimer cette option en soi comme elle faisait rien de base
        // avant ». From Favourites or Recent, the row led to the same sheet
        // in its account: only the top tab changed.
        fixture.componentRef.setInput('item', {
            uid: 'xtream::xtream-1::movie:99',
            name: 'Movie One',
            contentType: 'movie',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream Portal',
            xtreamId: 99,
            categoryId: 42,
        } satisfies UnifiedCollectionItem);

        fixture.detectChanges();
        await fixture.whenStable();
        await Promise.resolve();
        fixture.detectChanges();

        expect(fixture.componentInstance.detailInjector()).not.toBeNull();
        const host = fixture.componentInstance as unknown as Record<
            string,
            unknown
        >;
        expect(host['openInPortal']).toBeUndefined();
        expect(host['viewInPortalAvailable']).toBeUndefined();
        expect(routerNavigate).not.toHaveBeenCalled();
    });
});
