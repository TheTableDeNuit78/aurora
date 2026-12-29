import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Component, input, output, signal, Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { provideMockStore } from '@ngrx/store/testing';
import { TranslateModule } from '@ngx-translate/core';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    loadedCatalogSizes,
    UnifiedCollectionPageComponent,
} from '@iptvnator/portal/shared/ui';
import {
    CollectionScope,
    SeriesResumeTarget,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    BAR_PAGE_AHEAD,
    WORKSPACE_SHELL_ACTIONS,
    WorkspaceShellActions,
} from '@iptvnator/workspace/shell/util';
import { CollectionDetailComponents } from './collection-detail-components';
import {
    GlobalCollectionDetailHostComponent,
    GlobalCollectionRouteComponent,
} from './global-collection-route.component';

@Component({
    selector: 'app-xtream-collection-detail',
    template: '',
})
class MockXtreamCollectionDetailComponent {
    readonly item = input<UnifiedCollectionItem | null>(null);
    readonly seriesResume = input<SeriesResumeTarget | null>(null);
    readonly closeRequested = output<void>();
}

@Component({
    selector: 'app-stalker-collection-detail',
    template: '',
})
class MockStalkerCollectionDetailComponent {
    readonly item = input<UnifiedCollectionItem | null>(null);
    readonly seriesResume = input<SeriesResumeTarget | null>(null);
    readonly closeRequested = output<void>();
}

jest.unstable_mockModule('@iptvnator/portal/xtream/feature', () => ({
    XtreamCollectionDetailComponent: MockXtreamCollectionDetailComponent,
}));
jest.unstable_mockModule('@iptvnator/portal/stalker/feature', () => ({
    StalkerCollectionDetailComponent: MockStalkerCollectionDetailComponent,
}));

@Component({
    imports: [GlobalCollectionDetailHostComponent],
    template: `
        <app-global-collection-detail-host
            [item]="item()"
            [seriesResume]="seriesResume()"
            (closeRequested)="closeCount = closeCount + 1"
        />
    `,
})
class WrapperComponent {
    readonly item = signal<UnifiedCollectionItem | null>(null);
    readonly seriesResume = signal<SeriesResumeTarget | null>(null);
    closeCount = 0;
}

const xtreamSeriesItem: UnifiedCollectionItem = {
    uid: 'xtream::xtream-1::series:103',
    name: 'Resume Series',
    contentType: 'series',
    sourceType: 'xtream',
    playlistId: 'xtream-1',
    playlistName: 'Xtream One',
    xtreamId: 103,
    categoryId: 3,
};

describe('GlobalCollectionDetailHostComponent', () => {
    let fixture: ComponentFixture<WrapperComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [WrapperComponent, TranslateModule.forRoot()],
        }).compileComponents();

        fixture = TestBed.createComponent(WrapperComponent);
    });

    afterEach(() => {
        fixture?.destroy();
    });

    function queryDetail() {
        return fixture.debugElement.query(
            By.directive(MockXtreamCollectionDetailComponent)
        );
    }

    async function stabilize(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        await new Promise((resolve) => setTimeout(resolve, 0));
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    }

    it('mocks the xtream feature barrel', async () => {
        const mod = await import('@iptvnator/portal/xtream/feature');
        expect(mod.XtreamCollectionDetailComponent).toBe(
            MockXtreamCollectionDetailComponent as never
        );
    });

    it.each(['xtream', 'stalker'] as const)(
        'keeps the detail skeleton visible while the %s module loads',
        async (sourceType) => {
            let resolveComponent!: (component: Type<unknown>) => void;
            jest.spyOn(
                TestBed.inject(CollectionDetailComponents),
                'load'
            ).mockReturnValueOnce(
                new Promise((resolve) => (resolveComponent = resolve))
            );
            fixture.componentInstance.item.set({
                ...xtreamSeriesItem,
                sourceType,
            });
            fixture.detectChanges();
            expect(
                fixture.nativeElement.querySelector(
                    '[data-test-id="hero-skeleton"]'
                )
            ).not.toBeNull();

            resolveComponent(MockXtreamCollectionDetailComponent);
            await stabilize();
            expect(queryDetail()).not.toBeNull();
            expect(
                fixture.nativeElement.querySelector(
                    '[data-test-id="hero-skeleton"]'
                )
            ).toBeNull();
        }
    );

    // 5-HISTORIQUE-FAVORIS-FICHE-GRISE-F3: every opening went through
    // `import()`, a task later, and showed a grey image in between.
    it('draws a sheet whose code is already here on the first image, never the grey one', async () => {
        await TestBed.inject(CollectionDetailComponents).load('xtream');

        for (const xtreamId of [103, 104]) {
            fixture.componentInstance.item.set({
                ...xtreamSeriesItem,
                uid: `xtream::xtream-1::series:${xtreamId}`,
                xtreamId,
            });
            fixture.detectChanges();

            expect(queryDetail()?.componentInstance.item().xtreamId).toBe(
                xtreamId
            );
            expect(
                fixture.nativeElement.querySelector(
                    '[data-test-id="hero-skeleton"]'
                )
            ).toBeNull();
        }
    });

    it('renders nothing until an item arrives, nor for a source without a collection detail component', async () => {
        await stabilize();
        expect(queryDetail()).toBeNull();
        fixture.componentInstance.item.set({
            ...xtreamSeriesItem,
            uid: 'm3u::pl-1::vod:1',
            sourceType: 'm3u' as UnifiedCollectionItem['sourceType'],
            playlistId: 'pl-1',
        });
        await stabilize();

        expect(queryDetail()).toBeNull();
    });

    it('creates the Xtream detail with the series resume target attached', async () => {
        const seriesResume = {
            seriesXtreamId: 103,
            contentXtreamId: 2001,
            seasonNumber: 2,
            episodeNumber: 1,
        };
        fixture.componentInstance.seriesResume.set(seriesResume);
        fixture.componentInstance.item.set(xtreamSeriesItem);
        await stabilize();

        const detail = queryDetail();
        expect(detail).not.toBeNull();

        const instance =
            detail?.componentInstance as MockXtreamCollectionDetailComponent;
        expect(instance.item()?.xtreamId).toBe(103);
        expect(instance.seriesResume()).toEqual(seriesResume);
    });

    it('creates the Stalker detail with the series resume target attached', async () => {
        // A Stalker embedded-VOD show routes as a movie; the resume target
        // still has to reach the detail so the series view can consume it.
        const seriesResume = {
            seriesXtreamId: 17672,
            contentXtreamId: 1879880442,
            seasonNumber: 2,
            episodeNumber: 6,
        };
        fixture.componentInstance.seriesResume.set(seriesResume);
        fixture.componentInstance.item.set({
            uid: 'stalker::stalker-1::17672',
            name: 'Old School',
            contentType: 'movie',
            sourceType: 'stalker',
            playlistId: 'stalker-1',
            playlistName: 'Portal',
            stalkerId: '17672',
            categoryId: '7',
        });
        await stabilize();

        const detail = fixture.debugElement.query(
            By.directive(MockStalkerCollectionDetailComponent)
        );
        expect(detail).not.toBeNull();
        const instance =
            detail?.componentInstance as MockStalkerCollectionDetailComponent;
        expect(instance.item()?.stalkerId).toBe('17672');
        expect(instance.seriesResume()).toEqual(seriesResume);
    });

    it('preserves playback state when polling refreshes the same detail', async () => {
        fixture.componentInstance.item.set(xtreamSeriesItem);
        await stabilize();
        const original = queryDetail()?.componentInstance;
        const refreshed = {
            ...xtreamSeriesItem,
            name: 'Synthetic refreshed title',
        };
        fixture.componentInstance.item.set(refreshed);
        await stabilize();
        expect(queryDetail()?.componentInstance).toBe(original);
        expect(original.item()).toBe(refreshed);
        fixture.componentInstance.item.set({
            ...refreshed,
            uid: 'xtream::xtream-1::series:104',
            xtreamId: 104,
        });
        await stabilize();
        expect(queryDetail()?.componentInstance).not.toBe(original);
    });

    it('replaces a detail when the same provider ID has a different known identity', async () => {
        fixture.componentInstance.item.set({
            ...xtreamSeriesItem,
            xtreamIdentity: { tmdbId: 101, releaseYear: 2024 },
        });
        await stabilize();
        const original = queryDetail()?.componentInstance;
        fixture.componentInstance.item.set({
            ...xtreamSeriesItem,
            xtreamIdentity: { tmdbId: 102, releaseYear: 2025 },
        });
        await stabilize();
        expect(queryDetail()?.componentInstance).not.toBe(original);
    });

    it('re-emits close requests and clears the detail with the item', async () => {
        fixture.componentInstance.item.set(xtreamSeriesItem);
        await stabilize();

        const instance = queryDetail()
            ?.componentInstance as MockXtreamCollectionDetailComponent;
        instance.closeRequested.emit();
        expect(fixture.componentInstance.closeCount).toBe(1);

        fixture.componentInstance.item.set(null);
        await stabilize();

        expect(queryDetail()).toBeNull();
    });
});

/** The page under the switch, its inputs only. */
@Component({
    selector: 'app-unified-collection-page',
    template: '',
})
class FakeUnifiedCollectionPageComponent {
    readonly mode = input<'favorites' | 'recent'>('favorites');
    readonly playlistId = input<string | undefined>(undefined);
    readonly portalType = input<'m3u' | 'xtream' | 'stalker' | undefined>(
        undefined
    );
    readonly defaultScope = input<CollectionScope | undefined>(undefined);
    readonly catalogSizes = input<ReturnType<typeof loadedCatalogSizes>>(null);
    readonly detailContext = signal<object | null>(null);
    readonly isDetailPending = signal(false);
    readonly isLoading = signal(true);
}

// M1: on a phone, « Favoris | Historique » above the page, the open one lit.
describe('GlobalCollectionRouteComponent', () => {
    const playlistContext: Pick<
        PlaylistContextFacade,
        'activePlaylist' | 'activeProvider'
    > = {
        activePlaylist: signal(null),
        activeProvider: signal(null),
    };
    const shellActions: Pick<WorkspaceShellActions, 'openAddPlaylistDialog'> = {
        openAddPlaylistDialog: jest.fn(),
    };
    const xtreamStore: Parameters<typeof loadedCatalogSizes>[0] = {
        playlistId: () => null,
        vodStreamsPlaylistId: () => null,
        vodStreams: () => [],
        liveStreams: () => [],
        contentLoadStateByType: () => ({ live: 'idle', vod: 'idle' }),
    };
    const ACCOUNT = { _id: 'p1' } as PlaylistMeta;
    const readAhead = jest.fn();
    let opened: ComponentFixture<GlobalCollectionRouteComponent> | undefined;

    async function routeHost(
        mode: 'favorites' | 'recent',
        playlists: PlaylistMeta[] = [ACCOUNT]
    ): Promise<HTMLElement> {
        await TestBed.configureTestingModule({
            imports: [
                GlobalCollectionRouteComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                provideRouter([]),
                provideMockStore({
                    selectors: [
                        { selector: selectAllPlaylistsMeta, value: playlists },
                    ],
                }),
                { provide: PlaylistContextFacade, useValue: playlistContext },
                { provide: WORKSPACE_SHELL_ACTIONS, useValue: shellActions },
                { provide: XtreamStore, useValue: xtreamStore },
                { provide: BAR_PAGE_AHEAD, useValue: readAhead },
            ],
        })
            .overrideComponent(GlobalCollectionRouteComponent, {
                remove: { imports: [UnifiedCollectionPageComponent] },
                add: { imports: [FakeUnifiedCollectionPageComponent] },
            })
            .compileComponents();
        const route = TestBed.createComponent(GlobalCollectionRouteComponent);
        route.componentRef.setInput('mode', mode);
        route.detectChanges();
        opened = route;
        return route.nativeElement as HTMLElement;
    }

    it('switches between Favoris and Historique, the open one lit', async () => {
        const host = await routeHost('recent');

        const segments = [
            ...host.querySelectorAll<HTMLAnchorElement>(
                'nav.collection-switch a'
            ),
        ];
        expect(segments.map((a) => a.getAttribute('href'))).toEqual([
            '/workspace/global-favorites',
            '/workspace/global-recent',
        ]);
        expect(segments.map((a) => a.getAttribute('aria-current'))).toEqual([
            null,
            'page',
        ]);
        expect(segments.map((a) => a.classList.contains('is-active'))).toEqual([
            false,
            true,
        ]);
        expect(segments.map((a) => a.textContent?.trim())).toEqual([
            'WORKSPACE.SHELL.BAR.FAVORITES',
            'WORKSPACE.SHELL.BAR.HISTORY',
        ]);
        // Above the page, not inside it.
        expect(
            host.querySelector('nav.collection-switch')?.nextElementSibling
                ?.tagName
        ).toBe('APP-UNIFIED-COLLECTION-PAGE');

        // A switch replaces the address: the bar's « ‹ » leaves the screen
        // rather than going back to the other segment (T-ENTETE, 2nd step).
        const navigate = jest
            .spyOn(TestBed.inject(Router), 'navigateByUrl')
            .mockResolvedValue(true);
        for (const segment of segments) {
            segment.click();
        }
        expect(navigate).toHaveBeenCalledTimes(2);
        for (const [, extras] of navigate.mock.calls) {
            expect(extras).toEqual(
                expect.objectContaining({ replaceUrl: true })
            );
        }
    });

    it('lights Favoris on the favourites', async () => {
        const host = await routeHost('favorites');

        const segments = [
            ...host.querySelectorAll<HTMLAnchorElement>(
                'nav.collection-switch a'
            ),
        ];
        expect(segments.map((a) => a.getAttribute('aria-current'))).toEqual([
            'page',
            null,
        ]);
        expect(segments.map((a) => a.classList.contains('is-active'))).toEqual([
            true,
            false,
        ]);
    });

    // The mobile app, 3.31: 33px drawn, 8 more above and below. Read in the
    // source: jest drops a component's own styles.
    it('gives each segment 48px under the finger, on the phone only', () => {
        const source = readFileSync(
            resolve(
                process.cwd(),
                'apps/web/src/app/global-collection-route.component.ts'
            ),
            'utf8'
        );
        const [pc, phone] = source.split(
            '@media (hover: none) and (pointer: coarse) and (max-width: 699px) {'
        );
        expect(phone).toMatch(
            /\.collection-switch__segment \{\s*position: relative;/
        );
        expect(phone).toMatch(
            /\.collection-switch__segment::after \{[^}]*position: absolute;\s*inset: -8px 0;/
        );
        expect(pc).not.toContain('.collection-switch__segment::after');
    });

    // The mobile app, 3.37 (Hugo, 23 Dec 2026: « En haut, ça se chevauche »).
    it('leaves the top to an open title, and comes back with the list', async () => {
        const host = await routeHost('recent');
        const page = opened?.debugElement.query(
            By.directive(FakeUnifiedCollectionPageComponent)
        ).componentInstance as FakeUnifiedCollectionPageComponent;
        const shown = () => {
            opened?.detectChanges();
            return host.querySelector('nav.collection-switch') !== null;
        };
        expect(shown()).toBe(true);

        // Coming from Accueil: the title is still being looked for.
        page.isDetailPending.set(true);
        expect(shown()).toBe(false);
        page.detailContext.set({});
        page.isDetailPending.set(false);
        expect(shown()).toBe(false);

        page.detailContext.set(null);
        expect(shown()).toBe(true);
    });

    // 5-HISTORIQUE-FAVORIS-FICHE-GRISE-F3: the first title opened waits
    // for no code, and the list is never held up by it.
    it("loads its sheets' code once the list is read, for the accounts here only", async () => {
        await routeHost('recent', [
            { ...ACCOUNT, serverUrl: 'http://xtream.example' },
        ]);
        const code = TestBed.inject(CollectionDetailComponents);
        const warm = jest.spyOn(code, 'warm');
        const settle = async () => {
            opened?.detectChanges();
            await new Promise((resolve) => setTimeout(resolve, 0));
        };
        await settle();
        expect(warm).not.toHaveBeenCalled();

        const page = opened?.debugElement.query(
            By.directive(FakeUnifiedCollectionPageComponent)
        ).componentInstance as FakeUnifiedCollectionPageComponent;
        page.isLoading.set(false);
        await settle();
        expect(warm.mock.calls).toEqual([['xtream']]);
        await settle();
        expect(code.ready('xtream')).toBe(MockXtreamCollectionDetailComponent);
        expect(code.ready('stalker')).toBeNull();
    });

    // 5-FAVORIS-HISTORIQUE-DES-LE-SURVOL-F3.
    it.each([
        ['favorites', 'recent'],
        ['recent', 'favorites'],
    ] as const)(
        'on « %s », reads « %s » as the pointer reaches its button, never the open one',
        async (open, other) => {
            readAhead.mockClear();
            const host = await routeHost(open);
            for (const segment of host.querySelectorAll(
                '.collection-switch__segment'
            ))
                segment.dispatchEvent(new Event('pointerenter'));
            expect(readAhead.mock.calls).toEqual([[other]]);
        }
    );

    it('draws no switch without an account', async () => {
        const host = await routeHost('favorites', []);

        expect(host.querySelector('app-empty-state')).not.toBeNull();
        expect(host.querySelector('nav.collection-switch')).toBeNull();
    });
});
