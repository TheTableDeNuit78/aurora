import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
    signal,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule } from '@ngx-translate/core';
import {
    EpgPreferencesService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { StreamResolverService } from '@iptvnator/portal/shared/data-access';
import {
    keepMutedVerdict,
    LiveChannelChecker,
} from '@iptvnator/portal/xtream/muted-titles';
import {
    collectionEpgKey,
    PORTAL_SHEET_PREFETCH,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { ContentCardComponent } from '../content-card/content-card.component';
import {
    GridListComponent,
    GridListItem,
    GridTileProgram,
} from '../grid-list/grid-list.component';
import {
    favoriteTileProgress,
    UnifiedFavoritesFamiliesComponent,
} from './unified-favorites-families.component';

@Component({
    selector: 'app-grid-list',
    template: '',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
class StubGridListComponent {
    readonly items = input<GridListItem[]>([]);
    readonly variant = input<'poster' | 'logo'>('poster');
    readonly type = input('');
    readonly auroraTiles = input(false);
    readonly favoriteIds = input<ReadonlySet<string> | null>(null);
    readonly mutedIds = input<ReadonlySet<string> | null>(null);
    readonly tilePrograms = input<ReadonlyMap<string, GridTileProgram> | null>(
        null
    );
    readonly searchTerm = input('');
    readonly favoriteToggled = output<GridListItem>();
    readonly itemClicked = output<GridListItem>();
    readonly visibleItemsChange = output<readonly GridListItem[]>();
    readonly aheadItemsChange = output<readonly GridListItem[]>();
}

@Component({
    selector: 'app-content-card',
    template: '',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
class StubContentCardComponent {
    readonly aurora = input(false);
    readonly allowPostersOnly = input(true);
    readonly disabled = input(false);
    readonly statusLabel = input('');
    readonly posterUrl = input('');
    readonly title = input('');
    readonly type = input('');
    readonly playlistId = input<string | null>();
    readonly categoryId = input<string | number | null>();
    readonly showTypeBadge = input(true);
    readonly showRemoveButton = input(false);
    readonly removeTooltip = input('');
    readonly cardClick = output<void>();
    readonly cardPrefetch = output<{ urgent: boolean }>();
    readonly remove = output<void>();
}

const channel = (
    name: string,
    extra: Partial<UnifiedCollectionItem> = {}
): UnifiedCollectionItem => ({
    uid: `m3u::playlist-1::https://example.com/${name}.m3u8`,
    name,
    contentType: 'live',
    sourceType: 'm3u',
    playlistId: 'playlist-1',
    playlistName: 'Playlist One',
    streamUrl: `https://example.com/${name}.m3u8`,
    logo: `https://example.com/${name}.png`,
    tvgId: `${name}.tv`,
    addedAt: '2026-11-19T10:00:00.000Z',
    ...extra,
});

const title = (
    name: string,
    contentType: 'movie' | 'series',
    extra: Partial<UnifiedCollectionItem> = {}
): UnifiedCollectionItem => ({
    uid: `xtream::playlist-1::${contentType}:${name}`,
    name,
    contentType,
    sourceType: 'xtream',
    playlistId: 'playlist-1',
    playlistName: 'Playlist One',
    posterUrl: `https://example.com/${name}.jpg`,
    ...extra,
});

describe('UnifiedFavoritesFamiliesComponent (« Tout », T14 F4)', () => {
    let fixture: ComponentFixture<UnifiedFavoritesFamiliesComponent>;
    let epgEnabled: ReturnType<typeof signal<boolean>>;
    let loadEpgForItems: jest.Mock;
    const prefetch = jest.fn();
    const checkerVersion = signal(0);
    const checker = {
        version: checkerVersion.asReadonly(),
        usePlayback: jest.fn(),
        showById: jest.fn(),
        hide: jest.fn(),
    };

    beforeEach(async () => {
        prefetch.mockClear();
        localStorage.clear();
        checker.usePlayback.mockClear();
        checker.showById.mockClear();
        checker.hide.mockClear();
        epgEnabled = signal(true);
        loadEpgForItems = jest.fn().mockResolvedValue(new Map());
        await TestBed.configureTestingModule({
            imports: [
                UnifiedFavoritesFamiliesComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { resolvedEpgOffsetMinutes: signal(0) },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsEpg: true, supportsProviderEpg: true },
                },
                {
                    provide: EpgPreferencesService,
                    useValue: { enabled: epgEnabled },
                },
                {
                    provide: StreamResolverService,
                    useValue: { loadEpgForItems },
                },
                {
                    provide: PORTAL_SHEET_PREFETCH,
                    useValue: { prefetch },
                },
                { provide: LiveChannelChecker, useValue: checker },
            ],
        })
            .overrideComponent(UnifiedFavoritesFamiliesComponent, {
                remove: { imports: [GridListComponent, ContentCardComponent] },
                add: {
                    imports: [StubGridListComponent, StubContentCardComponent],
                },
            })
            .compileComponents();
        fixture = TestBed.createComponent(UnifiedFavoritesFamiliesComponent);
    });

    const grid = () =>
        fixture.debugElement.query(By.directive(StubGridListComponent))
            ?.componentInstance as StubGridListComponent | undefined;
    const cards = () =>
        fixture.debugElement
            .queryAll(By.directive(StubContentCardComponent))
            .map((card) => card.componentInstance as StubContentCardComponent);
    const text = (selector: string) =>
        Array.from(
            (fixture.nativeElement as HTMLElement).querySelectorAll(selector)
        ).map((element) => element.textContent?.trim());

    function show(
        items: UnifiedCollectionItem[],
        inputs: Record<string, unknown> = {}
    ): void {
        fixture.componentRef.setInput('items', items);
        for (const [name, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(name, value);
        }
        fixture.detectChanges();
    }

    it('lays « Tout » out as the old app: the channels on tiles, then films and series together', () => {
        show([
            channel('Arte'),
            title('Dune', 'movie', { categoryId: 7 }),
            channel('BFM'),
            title('Severance', 'series'),
        ]);

        expect(text('.fav-family__title')).toEqual([
            'WORKSPACE.GLOBAL_FAVORITES.FAMILY_CHANNELS',
            'WORKSPACE.GLOBAL_FAVORITES.FAMILY_MEDIA',
        ]);
        expect(text('.fav-family__count')).toEqual(['2', '2']);
        expect(text('.fav-family__note')).toEqual([
            'WORKSPACE.GLOBAL_FAVORITES.FAMILY_CHANNELS_NOTE',
        ]);
        // Direct's tiles, each favourite starred by its row's uid.
        const tiles = grid();
        expect(tiles?.auroraTiles()).toBe(true);
        expect(tiles?.variant()).toBe('logo');
        expect(tiles?.type()).toBe('live');
        expect(tiles?.items()).toEqual([
            {
                xtream_id: channel('Arte').uid,
                name: 'Arte',
                stream_icon: 'https://example.com/Arte.png',
                tv_archive: null,
                tv_archive_duration: null,
            },
            {
                xtream_id: channel('BFM').uid,
                name: 'BFM',
                stream_icon: 'https://example.com/BFM.png',
                tv_archive: null,
                tv_archive_duration: null,
            },
        ]);
        expect([...(tiles?.favoriteIds() ?? [])]).toEqual([
            channel('Arte').uid,
            channel('BFM').uid,
        ]);
        // The old jaquettes, in IPTVnator's order, never a channel.
        expect(cards().map((card) => [card.title(), card.aurora()])).toEqual([
            ['Dune', true],
            ['Severance', true],
        ]);
        expect(cards().map((card) => card.removeTooltip())).toEqual([
            'PORTALS.REMOVE_FROM_FAVORITES',
            'PORTALS.REMOVE_FROM_FAVORITES',
        ]);
        // Each card's account and category, for the language its category
        // names (D1202; seen missing by the 5 on 22 Nov 2026 at 01:40).
        expect(
            cards().map((card) => [card.playlistId(), card.categoryId()])
        ).toEqual([
            ['playlist-1', 7],
            ['playlist-1', null],
        ]);
    });

    it('orders the tiles as the rail does and applies the search to both families', () => {
        const items = [
            channel('Zeta'),
            channel('Alpha'),
            title('Matrix', 'movie'),
            title('Alien', 'movie'),
        ];
        show(items, { sortMode: 'name-asc' });
        expect(
            grid()
                ?.items()
                .map((tile) => tile.name)
        ).toEqual(['Alpha', 'Zeta']);

        show(items, { searchTerm: 'al' });
        expect(
            grid()
                ?.items()
                .map((tile) => tile.name)
        ).toEqual(['Alpha']);
        expect(cards().map((card) => card.title())).toEqual(['Alien']);

        // A family with nothing left goes; nothing at all says so.
        show(items, { searchTerm: 'matr' });
        expect(grid()).toBeUndefined();
        expect(text('.fav-family__title')).toEqual([
            'WORKSPACE.GLOBAL_FAVORITES.FAMILY_MEDIA',
        ]);
        show(items, { searchTerm: 'nothing' });
        expect(text('.fav-family__none')).toEqual([
            'WORKSPACE.GLOBAL_FAVORITES.NO_RESULTS',
        ]);
    });

    it('plays a tile’s channel, takes the favourite away from its star, and never plays a muted one', () => {
        const gone = channel('Gone', { catalogStatus: 'missing' });
        show([channel('Arte'), gone]);
        const opened = jest.fn();
        const removed = jest.fn();
        fixture.componentInstance.channelOpened.subscribe(opened);
        fixture.componentInstance.removeItem.subscribe(removed);
        const tiles = grid();
        expect([...(tiles?.mutedIds() ?? [])]).toEqual([gone.uid]);

        const [arteTile, goneTile] = tiles?.items() ?? [];
        tiles?.itemClicked.emit(arteTile);
        tiles?.itemClicked.emit(goneTile);
        tiles?.favoriteToggled.emit(goneTile);

        expect(opened.mock.calls).toEqual([[channel('Arte')]]);
        expect(removed.mock.calls).toEqual([[gone]]);
    });

    // C229 a (Hugo, 30 Nov 2026 at 17:18: « Pour France 2, je l'ai mis en
    // favori, mais je n'ai pas le triangle dans les favoris »).
    describe('the ⚠ of a muted channel (C229 a)', () => {
        const xtream = (name: string, id: number, playlistId = 'acc') =>
            channel(name, {
                uid: `xtream::${playlistId}::${id}`,
                sourceType: 'xtream',
                playlistId,
                xtreamId: id,
            });
        const tf1 = xtream('TF1', 1);
        const france2 = xtream('France 2', 2);
        const arte = xtream('Arte', 7, 'other');

        it('puts it on a channel muted in the list Direct and the home page read, and follows it', () => {
            keepMutedVerdict('acc', 'live', 2, true);
            show([tf1, france2, channel('M3U'), arte]);
            expect([...(grid()?.mutedIds() ?? [])]).toEqual([france2.uid]);

            // Back (asked again anywhere): its ⚠ goes; a new one comes.
            keepMutedVerdict('acc', 'live', 2, false);
            keepMutedVerdict('other', 'live', 7, true);
            checkerVersion.update((count) => count + 1);
            fixture.detectChanges();
            expect([...(grid()?.mutedIds() ?? [])]).toEqual([arte.uid]);
        });

        it('tells the checker each account’s channels: on screen, the 50 after, then the others', () => {
            show([tf1, france2, channel('M3U'), arte]);
            expect(checker.usePlayback).toHaveBeenCalled();
            expect(checker.showById.mock.calls.at(-2)).toEqual([
                expect.stringMatching(/:acc$/u),
                'acc',
                { visible: [], ahead: [], extras: [1, 2] },
            ]);
            expect(checker.showById.mock.calls.at(-1)).toEqual([
                expect.stringMatching(/:other$/u),
                'other',
                { visible: [], ahead: [], extras: [7] },
            ]);

            const [tf1Tile, france2Tile, , arteTile] = grid()?.items() ?? [];
            grid()?.visibleItemsChange.emit([france2Tile]);
            grid()?.aheadItemsChange.emit([arteTile, tf1Tile]);
            fixture.detectChanges();
            expect(checker.showById).toHaveBeenLastCalledWith(
                expect.stringMatching(/:other$/u),
                'other',
                { visible: [], ahead: [7], extras: [7] }
            );
            expect(
                checker.showById.mock.calls
                    .filter(([, id]) => id === 'acc')
                    .at(-1)
            ).toEqual([
                expect.stringMatching(/:acc$/u),
                'acc',
                { visible: [2], ahead: [1], extras: [1, 2] },
            ]);

            // A channel's account gone from the page: its screen goes.
            show([tf1]);
            expect(checker.hide).toHaveBeenCalledWith(
                expect.stringMatching(/:other$/u)
            );
            fixture.destroy();
            expect(checker.hide).toHaveBeenCalledWith(
                expect.stringMatching(/:acc$/u)
            );
        });
    });

    it('keeps the catalog status of an unavailable title and opens only a reachable one', () => {
        const missing = title('Lost', 'movie', { catalogStatus: 'missing' });
        const dune = title('Dune', 'movie');
        show([dune, missing]);
        const selected = jest.fn();
        const removed = jest.fn();
        fixture.componentInstance.itemSelected.subscribe(selected);
        fixture.componentInstance.removeItem.subscribe(removed);

        const [duneCard, lostCard] = cards();
        expect([lostCard.disabled(), lostCard.allowPostersOnly()]).toEqual([
            true,
            false,
        ]);
        expect(lostCard.statusLabel()).toBe(
            'WORKSPACE.GLOBAL_FAVORITES.CATALOG_MISSING'
        );
        expect([duneCard.disabled(), duneCard.statusLabel()]).toEqual([
            false,
            '',
        ]);

        duneCard.cardClick.emit();
        lostCard.cardClick.emit();
        lostCard.remove.emit();
        expect(selected.mock.calls).toEqual([[dune]]);
        expect(removed.mock.calls).toEqual([[missing]]);
    });

    // C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
    // ect »).
    it('asks ahead for the sheet of a saved Xtream title its card is rested on', () => {
        show([
            title('Dune', 'movie', { xtreamId: 7, categoryId: 3 }),
            title('Lost', 'series', {
                xtreamId: 8,
                sourceType: 'stalker',
            }),
        ]);

        const [duneCard, lostCard] = cards();
        duneCard.cardPrefetch.emit({ urgent: true });
        lostCard.cardPrefetch.emit({ urgent: true });

        expect(prefetch.mock.calls).toEqual([
            [
                { kind: 'vod', id: 7, categoryId: 3, playlistId: 'playlist-1' },
                true,
            ],
        ]);
    });

    it('names no account for a Stalker title: only Xtream has categories to read', () => {
        show([
            title('Dune', 'movie', {
                sourceType: 'stalker',
                playlistId: 'stalker-1',
                categoryId: 'vod',
            }),
        ]);

        expect(
            cards().map((card) => [card.playlistId(), card.categoryId()])
        ).toEqual([[null, 'vod']]);
    });

    it('puts the programme on air and its bar on each tile, from IPTVnator’s EPG', async () => {
        const now = Date.now();
        const arte = channel('Arte');
        const bfm = channel('BFM');
        const onAir: EpgProgram = {
            start: new Date(now - 30 * 60_000).toISOString(),
            stop: new Date(now + 30 * 60_000).toISOString(),
            channel: 'Arte.tv',
            title: 'Le journal',
            desc: null,
            category: null,
        };
        loadEpgForItems.mockResolvedValue(
            new Map([
                [collectionEpgKey(arte), onAir],
                [collectionEpgKey(bfm), null],
            ])
        );
        show([arte, bfm, title('Dune', 'movie')]);
        await fixture.whenStable();
        fixture.detectChanges();

        // Only the channels are asked for, as the rail asks.
        expect(loadEpgForItems).toHaveBeenCalledWith([arte, bfm]);
        const programs = grid()?.tilePrograms();
        expect([...(programs?.keys() ?? [])]).toEqual([arte.uid]);
        expect(programs?.get(arte.uid)?.program).toBe(onAir);
        const progress = programs?.get(arte.uid)?.progress ?? -1;
        expect(progress).toBeGreaterThanOrEqual(49);
        expect(progress).toBeLessThanOrEqual(51);
    });

    it('asks for no guide while the guides are off', async () => {
        epgEnabled.set(false);
        show([channel('Arte')]);
        await fixture.whenStable();

        expect(loadEpgForItems).not.toHaveBeenCalled();
        expect(grid()?.tilePrograms()?.size).toBe(0);
    });
});

describe('favoriteTileProgress', () => {
    const program = (start: string, stop: string): EpgProgram => ({
        start,
        stop,
        channel: 'c',
        title: 't',
        desc: null,
        category: null,
    });
    const at = (time: string) => Date.parse(`2026-11-19T${time}:00.000Z`);

    it('measures how far a programme on air has run, in whole percent', () => {
        const show = program('2026-11-19T20:00:00Z', '2026-11-19T21:00:00Z');
        expect(favoriteTileProgress(show, at('20:00'))).toBe(0);
        expect(favoriteTileProgress(show, at('20:20'))).toBe(33);
        expect(favoriteTileProgress(show, at('20:45'))).toBe(75);
    });

    it('draws no bar before, after, or for a broken programme', () => {
        const show = program('2026-11-19T20:00:00Z', '2026-11-19T21:00:00Z');
        expect(favoriteTileProgress(show, at('19:59'))).toBeNull();
        expect(favoriteTileProgress(show, at('21:00'))).toBeNull();
        expect(
            favoriteTileProgress(program('bad', '2026-11-19T21:00:00Z'), 0)
        ).toBeNull();
        expect(
            favoriteTileProgress(
                program('2026-11-19T21:00:00Z', '2026-11-19T20:00:00Z'),
                at('20:30')
            )
        ).toBeNull();
    });
});
