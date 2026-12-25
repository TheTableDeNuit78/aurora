import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
    signal,
    WritableSignal,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule } from '@ngx-translate/core';
import {
    EpgPreferencesService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    KeptLiveProgramsService,
    StreamResolverService,
} from '@iptvnator/portal/shared/data-access';
import {
    collectionEpgKey,
    PORTAL_SHEET_PREFETCH,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import {
    EpgProgram,
    setCardTitleTranslator,
} from '@iptvnator/shared/interfaces';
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
    readonly unavailable = input<ReadonlyMap<string, string> | null>(null);
    readonly tilePrograms = input<ReadonlyMap<string, GridTileProgram> | null>(
        null
    );
    readonly searchTerm = input('');
    readonly favoriteToggled = output<GridListItem>();
    readonly itemClicked = output<GridListItem>();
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

    beforeEach(async () => {
        prefetch.mockClear();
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

        // By the name its card shows too (3R-LISTE-CHERCHE-TITRE-MONTRE-F1),
        // never a channel of the same name.
        setCardTitleTranslator((name) =>
            name === 'Alien' ? 'Le Huitième Passager' : null
        );
        try {
            show([...items, channel('Alien')], { searchTerm: 'huitieme' });
            expect(cards().map((card) => card.title())).toEqual(['Alien']);
            expect(grid()).toBeUndefined();
        } finally {
            setCardTitleTranslator(null);
        }
    });

    it('plays a tile’s channel, takes the favourite away from its star, and never plays one gone from the catalogue', () => {
        const gone = channel('Gone', { catalogStatus: 'missing' });
        const unsure = channel('Unsure', { catalogStatus: 'unknown' });
        show([channel('Arte'), gone, unsure]);
        const opened = jest.fn();
        const removed = jest.fn();
        fixture.componentInstance.channelOpened.subscribe(opened);
        fixture.componentInstance.removeItem.subscribe(removed);
        const tiles = grid();
        // Each marked tile says why: gone, or nobody could tell.
        expect([...(tiles?.unavailable() ?? [])]).toEqual([
            [gone.uid, 'WORKSPACE.GLOBAL_FAVORITES.CATALOG_MISSING'],
            [unsure.uid, 'WORKSPACE.GLOBAL_FAVORITES.CATALOG_UNKNOWN'],
        ]);

        const [arteTile, goneTile, unsureTile] = tiles?.items() ?? [];
        tiles?.itemClicked.emit(arteTile);
        tiles?.itemClicked.emit(goneTile);
        tiles?.itemClicked.emit(unsureTile);
        tiles?.favoriteToggled.emit(goneTile);

        expect(opened.mock.calls).toEqual([[channel('Arte')]]);
        expect(removed.mock.calls).toEqual([[gone]]);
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
        expect(loadEpgForItems).toHaveBeenCalledWith(
            [arte, bfm],
            expect.any(Function)
        );
        const programs = grid()?.tilePrograms();
        expect([...(programs?.keys() ?? [])]).toEqual([arte.uid]);
        expect(programs?.get(arte.uid)?.program).toBe(onAir);
        const progress = programs?.get(arte.uid)?.progress ?? -1;
        expect(progress).toBeGreaterThanOrEqual(49);
        expect(progress).toBeLessThanOrEqual(51);
    });

    it('puts each programme on its tile as soon as it is known, the others left as they are', async () => {
        const arte = channel('Arte');
        const bfm = channel('BFM');
        const onAir = (item: UnifiedCollectionItem) =>
            [
                collectionEpgKey(item),
                {
                    start: new Date(Date.now() - 60_000).toISOString(),
                    stop: new Date(Date.now() + 60_000).toISOString(),
                    channel: item.name,
                    title: `Sur ${item.name}`,
                    desc: null,
                    category: null,
                },
            ] as const;
        let finish!: (programs: Map<string | null, EpgProgram>) => void;
        loadEpgForItems.mockReturnValue(
            new Promise((resolve) => {
                finish = resolve;
            })
        );
        const shown = () => {
            fixture.detectChanges();
            return [...(grid()?.tilePrograms()?.keys() ?? [])];
        };
        show([arte, bfm]);
        const onKnown = loadEpgForItems.mock.calls[0][1];

        onKnown(new Map([onAir(bfm)]));
        expect(shown()).toEqual([bfm.uid]);
        onKnown(new Map([onAir(arte)]));
        expect(shown()).toEqual([arte.uid, bfm.uid]);

        // The whole answer has the last word.
        finish(new Map([onAir(arte)]));
        await fixture.whenStable();
        expect(shown()).toEqual([arte.uid]);

        // An answer landing after the guides were turned off shows nothing.
        epgEnabled.set(false);
        fixture.detectChanges();
        onKnown(new Map([onAir(bfm)]));
        expect(shown()).toEqual([]);
    });

    // 5-FAVORIS-DIRECT-EN-COURS-DES-LA-1RE-IMAGE-F4: every visit began with
    // empty tiles.
    it('opens on what was heard last and is still on at the shown clock, before any answer', async () => {
        const [arte, bfm, gulli] = ['Arte', 'BFM', 'Gulli'].map((name) =>
            channel(name)
        );
        const heard = (
            item: UnifiedCollectionItem,
            from: number,
            to: number,
            title = `Sur ${item.name}`
        ) =>
            [
                collectionEpgKey(item) as string,
                {
                    start: new Date(Date.now() + from * 60_000).toISOString(),
                    stop: new Date(Date.now() + to * 60_000).toISOString(),
                    channel: item.name,
                    title,
                    desc: null,
                    category: null,
                },
            ] as const;
        TestBed.inject(KeptLiveProgramsService).keeper()(
            new Map([heard(arte, -90, -30), heard(bfm, -30, 30)])
        );
        // The guide is shown an hour later than it says.
        (
            TestBed.inject(SettingsStore)
                .resolvedEpgOffsetMinutes as unknown as WritableSignal<number>
        ).set(60);
        let finish!: (programs: Map<string, EpgProgram>) => void;
        loadEpgForItems.mockReturnValue(
            new Promise((resolve) => {
                finish = resolve;
            })
        );
        const shown = () =>
            [...(grid()?.tilePrograms()?.values() ?? [])].map(
                ({ program }) => program.title
            );

        show([arte, bfm, gulli]);
        expect(loadEpgForItems).toHaveBeenCalledTimes(1);
        expect(shown()).toEqual(['Sur Arte']);

        // The answer has the last word.
        finish(new Map([heard(gulli, -90, -30, 'Le dessin animé')]));
        await fixture.whenStable();
        fixture.detectChanges();
        expect(shown()).toEqual(['Le dessin animé']);
    });

    // 5-FAVORIS-EMISSION-FINIE-RESTE-F8: it stayed until the page was left.
    it('shows what follows as a programme ends, asking for its tile alone, and later again where nothing follows', async () => {
        const clock = (time: string) => `2026-12-23T${time}:00.000Z`;
        jest.useFakeTimers({ now: Date.parse(clock('20:59')) + 48_000 });
        try {
            const guide: Record<string, [string, string, string][]> = {
                Arte: [
                    ['20:00', '21:00', 'Le film'],
                    ['21:00', '22:00', 'Le débat'],
                ],
                BFM: [
                    ['20:00', '21:00', 'Le journal'],
                    ['21:03', '22:00', 'La météo'],
                ],
                Gulli: [
                    ['20:30', '21:30', 'Le dessin animé'],
                    ['21:30', '22:00', 'Le conte'],
                ],
            };
            const onAir = (item: UnifiedCollectionItem): EpgProgram | null => {
                const now = new Date().toISOString();
                const found = guide[item.name].find(
                    ([start, stop]) => clock(start) <= now && now < clock(stop)
                );
                if (!found) return null;
                return {
                    start: clock(found[0]),
                    stop: clock(found[1]),
                    channel: item.name,
                    title: found[2],
                    desc: null,
                    category: null,
                };
            };
            const asked: string[] = [];
            loadEpgForItems.mockImplementation(
                async (items: UnifiedCollectionItem[]) => {
                    const names = items.map((item) => item.name).join('+');
                    asked.push(
                        `${new Date().toISOString().slice(11, 19)} ${names}`
                    );
                    return new Map(
                        items.map((item) => [
                            collectionEpgKey(item),
                            onAir(item),
                        ])
                    );
                }
            );
            const titlesAfter = async (seconds: number) => {
                await jest.advanceTimersByTimeAsync(seconds * 1000);
                fixture.detectChanges();
                return [...(grid()?.tilePrograms()?.values() ?? [])].map(
                    ({ program }) => program.title
                );
            };
            const [arte, bfm, gulli] = ['Arte', 'BFM', 'Gulli'].map((name) =>
                channel(name)
            );
            fixture.destroy();
            fixture = TestBed.createComponent(
                UnifiedFavoritesFamiliesComponent
            );
            show([arte, bfm, gulli]);
            expect(await titlesAfter(11)).toEqual([
                'Le film',
                'Le journal',
                'Le dessin animé',
            ]);

            expect(await titlesAfter(1)).toEqual([
                'Le débat',
                'Le dessin animé',
            ]);
            expect(await titlesAfter(4 * 60)).toEqual([
                'Le débat',
                'La météo',
                'Le dessin animé',
            ]);
            expect(asked).toEqual([
                '20:59:48 Arte+BFM+Gulli',
                '21:00:00 Arte+BFM',
                '21:02:00 BFM',
                '21:04:00 BFM',
            ]);

            // One question at a time, and an answer landing after a newer
            // whole load changes nothing.
            let late!: (programs: Map<string | null, EpgProgram>) => void;
            loadEpgForItems.mockReturnValueOnce(
                new Promise((resolve) => {
                    late = resolve;
                })
            );
            await titlesAfter(26 * 60 + 30);
            show([arte, gulli]);
            expect(await titlesAfter(1)).toEqual(['Le débat', 'Le conte']);
            expect(asked.slice(4)).toEqual(['21:30:30 Arte+Gulli']);
            late(
                new Map([
                    [
                        collectionEpgKey(gulli),
                        { ...(onAir(gulli) as EpgProgram), title: 'Trop tard' },
                    ],
                ])
            );
            expect(await titlesAfter(1)).toEqual(['Le débat', 'Le conte']);
        } finally {
            jest.useRealTimers();
        }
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
