import { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { Channel } from '@iptvnator/shared/interfaces';
import { ChannelDetailsDialogComponent } from '../channel-details-dialog/channel-details-dialog.component';
import { AllChannelsViewComponent } from './all-channels-view.component';

const ALL_CHANNELS_SORT_STORAGE_KEY = 'm3u-all-channels-sort-mode';

function createChannel(id: string, name: string, url: string): Channel {
    return {
        epgParams: '',
        group: {
            title: 'News',
        },
        http: {
            origin: '',
            referrer: '',
            'user-agent': '',
        },
        id,
        name,
        radio: 'false',
        tvg: {
            id: `${id}-tvg`,
            logo: '',
            name,
            rec: '7',
            url: '',
        },
        url,
        catchup: {
            days: '7',
            type: 'shift',
        },
    } as Channel;
}

describe('AllChannelsViewComponent', () => {
    let fixture: ComponentFixture<AllChannelsViewComponent>;
    let component: AllChannelsViewComponent;
    let dialog: { open: jest.Mock };

    const primaryChannel = createChannel(
        'channel-1',
        'News One',
        'https://example.com/news-one.m3u8'
    );

    beforeEach(async () => {
        localStorage.removeItem(ALL_CHANNELS_SORT_STORAGE_KEY);

        dialog = {
            open: jest.fn(),
        };

        await TestBed.configureTestingModule({
            imports: [
                AllChannelsViewComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: MatDialog,
                    useValue: dialog,
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(AllChannelsViewComponent);
        component = fixture.componentInstance;

        fixture.componentRef.setInput('channels', [primaryChannel]);
        fixture.componentRef.setInput('searchTerm', '');
        fixture.componentRef.setInput('channelEpgMap', new Map<string, null>());
        fixture.componentRef.setInput(
            'channelIconMap',
            new Map<string, string>()
        );
        fixture.componentRef.setInput('progressTick', 0);
        fixture.componentRef.setInput('shouldShowEpg', false);
        fixture.componentRef.setInput('itemSize', 52);
        fixture.componentRef.setInput('favoriteIds', new Set<string>());
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
        localStorage.removeItem(ALL_CHANNELS_SORT_STORAGE_KEY);
    });

    it('filters the Turkish dotted capital İ case-insensitively (issue #609)', () => {
        const turkishChannel = createChannel(
            'channel-2',
            'İnşaat Kanalı',
            'https://example.com/insaat.m3u8'
        );
        fixture.componentRef.setInput('channels', [
            primaryChannel,
            turkishChannel,
        ]);

        fixture.componentRef.setInput('searchTerm', 'inş');
        fixture.detectChanges();
        expect(component.filteredChannels()).toEqual([turkishChannel]);

        fixture.componentRef.setInput('searchTerm', 'İNŞ');
        fixture.detectChanges();
        expect(component.filteredChannels()).toEqual([turkishChannel]);

        fixture.componentRef.setInput('searchTerm', 'news');
        fixture.detectChanges();
        expect(component.filteredChannels()).toEqual([primaryChannel]);
    });

    // The lock of the cause (5-DIRECT-F5): each letter typed read and folded
    // the name of every channel again, then sorted what it had found.
    it('reads each channel once, however many letters are typed', () => {
        let reads = 0;
        const counted = (id: string, name: string): Channel =>
            Object.defineProperty(
                createChannel(id, name, `https://example.com/${id}.m3u8`),
                'name',
                {
                    get: () => {
                        reads += 1;
                        return name;
                    },
                }
            );
        component.setAllChannelsSortMode('name-desc');
        fixture.componentRef.setInput('channels', [
            counted('arte', 'Arte'),
            counted('teva', 'Téva'),
            counted('tf1', 'TF1'),
        ]);
        const type = (term: string) => {
            fixture.componentRef.setInput('searchTerm', term);
            return component.filteredChannels().map((channel) => channel.id);
        };

        expect(type('t')).toEqual(['tf1', 'teva', 'arte']);
        const afterFirstLetter = reads;
        expect(afterFirstLetter).toBeGreaterThan(0);

        expect(type('te')).toEqual(['teva', 'arte']);
        expect(type('tev')).toEqual(['teva']);
        expect(reads).toBe(afterFirstLetter);
    });

    it('defaults to playlist order when no saved sort mode exists', () => {
        expect(component.allChannelsSortMode()).toBe('server');
        expect(component.allChannelsSortLabelKey()).toBe(
            'CHANNELS.SORT_PLAYLIST_ORDER'
        );
    });

    it('restores a saved valid sort mode and ignores invalid stored values', () => {
        fixture.destroy();
        localStorage.setItem(ALL_CHANNELS_SORT_STORAGE_KEY, 'name-asc');

        fixture = TestBed.createComponent(AllChannelsViewComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('channels', [primaryChannel]);
        fixture.componentRef.setInput('searchTerm', '');
        fixture.componentRef.setInput('channelEpgMap', new Map<string, null>());
        fixture.componentRef.setInput(
            'channelIconMap',
            new Map<string, string>()
        );
        fixture.componentRef.setInput('progressTick', 0);
        fixture.componentRef.setInput('shouldShowEpg', false);
        fixture.componentRef.setInput('itemSize', 52);
        fixture.componentRef.setInput('favoriteIds', new Set<string>());
        fixture.detectChanges();

        expect(component.allChannelsSortMode()).toBe('name-asc');
        expect(component.allChannelsSortLabelKey()).toBe(
            'WORKSPACE.SORT_NAME_ASC'
        );

        fixture.destroy();
        localStorage.setItem(ALL_CHANNELS_SORT_STORAGE_KEY, 'invalid');

        fixture = TestBed.createComponent(AllChannelsViewComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('channels', [primaryChannel]);
        fixture.componentRef.setInput('searchTerm', '');
        fixture.componentRef.setInput('channelEpgMap', new Map<string, null>());
        fixture.componentRef.setInput(
            'channelIconMap',
            new Map<string, string>()
        );
        fixture.componentRef.setInput('progressTick', 0);
        fixture.componentRef.setInput('shouldShowEpg', false);
        fixture.componentRef.setInput('itemSize', 52);
        fixture.componentRef.setInput('favoriteIds', new Set<string>());
        fixture.detectChanges();

        expect(component.allChannelsSortMode()).toBe('server');
    });

    it('persists sort mode changes', () => {
        component.setAllChannelsSortMode('name-desc');

        expect(component.allChannelsSortMode()).toBe('name-desc');
        expect(localStorage.getItem(ALL_CHANNELS_SORT_STORAGE_KEY)).toBe(
            'name-desc'
        );
    });

    it('sorts all channels by playlist order, name ascending, and name descending', () => {
        const alphaSignal = createChannel(
            'sort-1',
            'Alpha Signal',
            'https://example.com/alpha-signal.m3u8'
        );
        const zuluVision = createChannel(
            'sort-2',
            'Zulu Vision',
            'https://example.com/zulu-vision.m3u8'
        );
        const middleNews = createChannel(
            'sort-3',
            'Middle News',
            'https://example.com/middle-news.m3u8'
        );

        fixture.componentRef.setInput('channels', [
            zuluVision,
            alphaSignal,
            middleNews,
        ]);
        fixture.detectChanges();

        expect(
            component.filteredChannels().map((channel) => channel.name)
        ).toEqual(['Zulu Vision', 'Alpha Signal', 'Middle News']);

        component.setAllChannelsSortMode('name-asc');
        fixture.detectChanges();

        expect(
            component.filteredChannels().map((channel) => channel.name)
        ).toEqual(['Alpha Signal', 'Middle News', 'Zulu Vision']);

        component.setAllChannelsSortMode('name-desc');
        fixture.detectChanges();

        expect(
            component.filteredChannels().map((channel) => channel.name)
        ).toEqual(['Zulu Vision', 'Middle News', 'Alpha Signal']);

        // 5-M3U-CHAQUE-LETTRE-F8: the list follows each letter, so a letter
        // filters the sorted channels and never sorts them again.
        fixture.componentRef.setInput('searchTerm', 'si');
        const sort = jest.spyOn(Array.prototype, 'sort');
        const found = component.filteredChannels();
        const sorts = sort.mock.calls.length;
        sort.mockRestore();
        expect(found).toEqual([zuluVision, alphaSignal]);
        expect(sorts).toBe(0);
    });

    it('drops the title/sort/collapse header but keeps the persisted sort without it', () => {
        fixture.destroy();
        localStorage.setItem(ALL_CHANNELS_SORT_STORAGE_KEY, 'name-desc');

        fixture = TestBed.createComponent(AllChannelsViewComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('channels', [
            createChannel('a', 'Alpha', 'https://example.com/a'),
            createChannel('z', 'Zulu', 'https://example.com/z'),
        ]);
        fixture.componentRef.setInput('searchTerm', '');
        fixture.componentRef.setInput('channelEpgMap', new Map<string, null>());
        fixture.componentRef.setInput(
            'channelIconMap',
            new Map<string, string>()
        );
        fixture.componentRef.setInput('progressTick', 0);
        fixture.componentRef.setInput('shouldShowEpg', false);
        fixture.componentRef.setInput('itemSize', 52);
        fixture.componentRef.setInput('showHeader', false);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.all-channels-header')
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector('.all-channels-divider')
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector('#all-channels')
        ).not.toBeNull();
        expect(
            component.filteredChannels().map((channel) => channel.name)
        ).toEqual(['Zulu', 'Alpha']);
    });

    it('emits sidebar toggle requests from the inline header action', () => {
        const sidebarToggleRequested = jest.fn();
        component.sidebarToggleRequested.subscribe(sidebarToggleRequested);

        const toggleButton = fixture.nativeElement.querySelector(
            '.all-channels-sidebar-toggle'
        ) as HTMLButtonElement;

        toggleButton.click();

        expect(sidebarToggleRequested).toHaveBeenCalledTimes(1);
    });

    it('offers the way back to the tiles while a channel plays', () => {
        const back = () =>
            fixture.nativeElement.querySelector(
                '[data-test-id="all-channels-back"]'
            ) as HTMLButtonElement | null;
        const tilesRequested = jest.fn();
        component.tilesRequested.subscribe(tilesRequested);
        expect(back()).toBeNull();

        fixture.componentRef.setInput('activeChannelUrl', primaryChannel.url);
        fixture.detectChanges();
        expect(back()?.getAttribute('aria-label')).toBe(
            'CHANNELS.BACK_TO_ALL_CHANNELS'
        );
        back()?.click();
        expect(tilesRequested).toHaveBeenCalledTimes(1);
    });

    describe('opened beside the channel that plays', () => {
        const many = Array.from({ length: 60 }, (_, index) =>
            createChannel(
                `many-${index}`,
                `Channel ${index}`,
                `https://example.com/many-${index}.m3u8`
            )
        );
        /** Each scroll: where to, and the list's height just then. */
        let scrolls: [number, string][];
        /** The rows the list draws, each time they change. */
        let drawn: { start: number; end: number }[];

        const open = async (activeChannelUrl?: string): Promise<void> => {
            fixture.destroy();
            fixture = TestBed.createComponent(AllChannelsViewComponent);
            for (const [name, value] of Object.entries({
                channels: many,
                channelEpgMap: new Map<string, null>(),
                channelIconMap: new Map<string, string>(),
                progressTick: 0,
                shouldShowEpg: false,
                itemSize: 52,
                activeChannelUrl,
            })) {
                fixture.componentRef.setInput(name, value);
            }
            fixture.autoDetectChanges();
            const viewport: CdkVirtualScrollViewport =
                fixture.debugElement.query(
                    By.directive(CdkVirtualScrollViewport)
                ).componentInstance;
            viewport.renderedRangeStream.subscribe((rows) => drawn.push(rows));
            await fixture.whenStable();
            await new Promise((resolve) => setTimeout(resolve, 50));
        };

        beforeEach(() => {
            scrolls = [];
            drawn = [];
            // jsdom has no Element.scrollTo.
            jest.spyOn(
                CdkVirtualScrollViewport.prototype,
                'scrollToOffset'
            ).mockImplementation(function (
                this: CdkVirtualScrollViewport,
                offset
            ) {
                const list = this.elementRef.nativeElement;
                const spacer = list.querySelector(
                    '.cdk-virtual-scroll-spacer'
                ) as HTMLElement;
                scrolls.push([offset, spacer.style.height]);
                list.scrollTop = offset;
            });
        });

        afterEach(() => jest.restoreAllMocks());

        // The lock of the cause (5-DIRECT-LISTE-OUVRE-SUR-LA-CHAINE-F7): the
        // list drew its top, went down, then drew these rows a frame later.
        it('draws its rows around it at once, a few above', async () => {
            await open(many[40].url);
            expect(scrolls).toEqual([[37 * 52, '3120px']]);
            expect(drawn).toEqual([{ start: 35, end: 41 }]);
        });

        it.each([
            ['nothing plays', undefined],
            ['it is one of the first rows', many[3].url],
            ['it left the playlist', 'https://example.com/gone.m3u8'],
        ])('stays at its top when %s', async (_, url) => {
            await open(url);
            expect(scrolls).toEqual([]);
        });
    });

    it('stores viewport coordinates for the context menu and opens the dialog for that channel', async () => {
        const openMenuSpy = jest
            .spyOn(component.channelContextMenu(), 'open')
            .mockImplementation();

        component.onChannelContextMenu(primaryChannel, {
            clientX: 144,
            clientY: 188,
        } as MouseEvent);
        await Promise.resolve();

        expect(component.contextMenuChannel()).toBe(primaryChannel);
        expect(openMenuSpy).toHaveBeenCalledWith(
            expect.objectContaining({ clientX: 144, clientY: 188 })
        );

        component.openChannelDetails();

        expect(dialog.open).toHaveBeenCalledWith(
            ChannelDetailsDialogComponent,
            expect.objectContaining({
                data: primaryChannel,
                maxWidth: 'calc(100vw - 32px)',
                width: '560px',
            })
        );
    });

    it('keeps the playlist logo when an EPG icon is also available', () => {
        const playlistLogo = 'https://example.com/playlist-logo.png';
        const channel = {
            ...primaryChannel,
            tvg: {
                ...primaryChannel.tvg,
                logo: playlistLogo,
            },
        };

        fixture.componentRef.setInput('channels', [channel]);
        fixture.componentRef.setInput(
            'channelIconMap',
            new Map([[channel.tvg.id, 'https://example.com/epg-logo.png']])
        );
        fixture.detectChanges();

        expect(
            component.getLogoForChannel(component.filteredChannels()[0])
        ).toBe(playlistLogo);
    });

    it('falls back to the EPG icon using tvg-name when tvg-id and playlist logo are missing', () => {
        const channel = {
            ...primaryChannel,
            tvg: {
                ...primaryChannel.tvg,
                id: '',
                logo: '',
                name: 'Guide News',
            },
        };

        fixture.componentRef.setInput('channels', [channel]);
        fixture.componentRef.setInput(
            'channelIconMap',
            new Map([['Guide News', 'https://example.com/guide-news.png']])
        );
        fixture.detectChanges();

        expect(
            component.getLogoForChannel(component.filteredChannels()[0])
        ).toBe('https://example.com/guide-news.png');
    });
});
