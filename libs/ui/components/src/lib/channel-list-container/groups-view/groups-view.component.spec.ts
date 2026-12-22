import { CdkFixedSizeVirtualScroll } from '@angular/cdk/scrolling';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';

import { Channel } from '@iptvnator/shared/interfaces';
import { ChannelDetailsDialogComponent } from '../channel-details-dialog/channel-details-dialog.component';
import { GroupManagementDialogComponent } from './group-management-dialog/group-management-dialog.component';
import { GroupChannelsSortService } from './group-channels-sort.service';
import { GroupsViewComponent } from './groups-view.component';

const GROUP_CHANNEL_SORT_STORAGE_KEY = 'm3u-groups-channel-sort-mode';

function createChannel(
    id: string,
    name: string,
    url: string,
    groupTitle: string
): Channel {
    return {
        epgParams: '',
        group: {
            title: groupTitle,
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
            rec: '',
            url: '',
        },
        url,
    } as Channel;
}

describe('GroupsViewComponent', () => {
    let fixture: ComponentFixture<GroupsViewComponent>;
    let component: GroupsViewComponent;
    let dialog: { open: jest.Mock };

    const sportsCenter = createChannel(
        'sports-1',
        'Sports Center',
        'http://example.com/sports-center.m3u8',
        'Sports'
    );
    const matchNight = createChannel(
        'sports-2',
        'Match Night',
        'http://example.com/match-night.m3u8',
        'Sports'
    );
    const worldUpdate = createChannel(
        'news-1',
        'World Update',
        'http://example.com/world-update.m3u8',
        'News'
    );
    const dailyBulletin = createChannel(
        'news-2',
        'Daily Bulletin',
        'http://example.com/daily-bulletin.m3u8',
        'News'
    );
    const movieClassic = createChannel(
        'movies-1',
        'Movie Classic',
        'http://example.com/movie-classic.m3u8',
        'Movies'
    );
    const scienceNow = createChannel(
        'science-1',
        'Science Now',
        'http://example.com/science-now.m3u8',
        'Series'
    );

    const groupedChannels: Record<string, Channel[]> = {
        Movies: [movieClassic],
        News: [worldUpdate, dailyBulletin],
        Series: [scienceNow],
        Sports: [sportsCenter, matchNight],
    };

    beforeAll(() => {
        Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
            configurable: true,
            value: jest.fn(),
            writable: true,
        });
    });

    beforeEach(async () => {
        localStorage.removeItem(GROUP_CHANNEL_SORT_STORAGE_KEY);

        dialog = {
            open: jest.fn(),
        };

        await TestBed.configureTestingModule({
            imports: [
                GroupsViewComponent,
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

        createComponent();
    });

    afterEach(() => {
        fixture.destroy();
        localStorage.removeItem(GROUP_CHANNEL_SORT_STORAGE_KEY);
    });

    function createComponent(
        overrides: Partial<{
            activeChannelUrl: string | undefined;
            favoriteIds: Set<string>;
            groupedChannels: Record<string, Channel[]>;
            hiddenGroupTitles: string[];
            progressTick: number;
            searchTerm: string;
            sidebarWidth: number | null;
            shouldShowEpg: boolean;
        }> = {}
    ): void {
        fixture = TestBed.createComponent(GroupsViewComponent);
        component = fixture.componentInstance;
        setInputs(overrides);
    }

    function setInputs(
        overrides: Partial<{
            activeChannelUrl: string | undefined;
            favoriteIds: Set<string>;
            groupedChannels: Record<string, Channel[]>;
            hiddenGroupTitles: string[];
            progressTick: number;
            searchTerm: string;
            sidebarWidth: number | null;
            shouldShowEpg: boolean;
        }> = {}
    ): void {
        fixture.componentRef.setInput(
            'groupedChannels',
            overrides.groupedChannels ?? groupedChannels
        );
        fixture.componentRef.setInput('searchTerm', overrides.searchTerm ?? '');
        fixture.componentRef.setInput('channelEpgMap', new Map<string, null>());
        fixture.componentRef.setInput(
            'channelIconMap',
            new Map<string, string>()
        );
        fixture.componentRef.setInput(
            'progressTick',
            overrides.progressTick ?? 0
        );
        fixture.componentRef.setInput(
            'shouldShowEpg',
            overrides.shouldShowEpg ?? true
        );
        fixture.componentRef.setInput(
            'activeChannelUrl',
            overrides.activeChannelUrl
        );
        fixture.componentRef.setInput(
            'favoriteIds',
            overrides.favoriteIds ?? new Set<string>()
        );
        fixture.componentRef.setInput(
            'hiddenGroupTitles',
            overrides.hiddenGroupTitles ?? []
        );
        fixture.componentRef.setInput(
            'sidebarWidth',
            overrides.sidebarWidth ?? 460
        );
        fixture.detectChanges();
    }

    it('sorts groups with numeric buckets before alphabetic buckets', () => {
        setInputs({
            groupedChannels: {
                'Group 10': [sportsCenter],
                'Group 2': [movieClassic],
                Alpha: [scienceNow],
            },
        });

        expect(component.filteredGroups().map((group) => group.key)).toEqual([
            'Group 2',
            'Group 10',
            'Alpha',
        ]);
    });

    it('defaults to playlist order when no saved sort mode exists', () => {
        expect(component.groupChannelSortMode()).toBe('server');
        expect(component.groupChannelSortLabelKey()).toBe(
            'CHANNELS.SORT_PLAYLIST_ORDER'
        );
    });

    it('keeps the virtual-scroll item size aligned with row EPG density', () => {
        setInputs({ shouldShowEpg: false });

        expect(component.itemSize()).toBe(52);
        expect(
            fixture.debugElement
                .query(By.css('cdk-virtual-scroll-viewport'))
                .injector.get(CdkFixedSizeVirtualScroll).itemSize
        ).toBe(52);

        setInputs({ shouldShowEpg: true });

        expect(component.itemSize()).toBe(68);
        expect(
            fixture.debugElement
                .query(By.css('cdk-virtual-scroll-viewport'))
                .injector.get(CdkFixedSizeVirtualScroll).itemSize
        ).toBe(68);
    });

    it('restores a saved valid sort mode and ignores invalid stored values', () => {
        fixture.destroy();
        localStorage.setItem(GROUP_CHANNEL_SORT_STORAGE_KEY, 'name-asc');
        createComponent();

        expect(component.groupChannelSortMode()).toBe('name-asc');
        expect(component.groupChannelSortLabelKey()).toBe(
            'WORKSPACE.SORT_NAME_ASC'
        );

        fixture.destroy();
        localStorage.setItem(GROUP_CHANNEL_SORT_STORAGE_KEY, 'invalid');
        createComponent();

        expect(component.groupChannelSortMode()).toBe('server');
    });

    it('falls back to an EPG icon for grouped channels without a playlist logo', () => {
        const channelWithoutLogo = {
            ...sportsCenter,
            tvg: {
                ...sportsCenter.tvg,
                logo: '',
            },
        };

        setInputs({
            groupedChannels: {
                Sports: [channelWithoutLogo],
            },
        });
        fixture.componentRef.setInput(
            'channelIconMap',
            new Map([
                [channelWithoutLogo.tvg.id, 'https://example.com/sports.png'],
            ])
        );
        fixture.detectChanges();

        expect(
            component.getLogoForChannel(component.selectedGroupChannels()[0])
        ).toBe('https://example.com/sports.png');
    });

    it('persists sort mode changes', () => {
        component.setGroupChannelSortMode('name-desc');

        expect(component.groupChannelSortMode()).toBe('name-desc');
        expect(localStorage.getItem(GROUP_CHANNEL_SORT_STORAGE_KEY)).toBe(
            'name-desc'
        );
    });

    it('sorts selected group channels by playlist order, name ascending, and name descending', () => {
        const alphaSignal = createChannel(
            'sort-1',
            'Alpha Signal',
            'http://example.com/alpha-signal.m3u8',
            'Sorted'
        );
        const zuluVision = createChannel(
            'sort-2',
            'Zulu Vision',
            'http://example.com/zulu-vision.m3u8',
            'Sorted'
        );
        const middleNews = createChannel(
            'sort-3',
            'Middle News',
            'http://example.com/middle-news.m3u8',
            'Sorted'
        );

        setInputs({
            groupedChannels: {
                Sorted: [zuluVision, alphaSignal, middleNews],
            },
        });

        expect(
            component.selectedGroupChannels().map((channel) => channel.name)
        ).toEqual(['Zulu Vision', 'Alpha Signal', 'Middle News']);

        component.setGroupChannelSortMode('name-asc');
        fixture.detectChanges();
        expect(
            component.selectedGroupChannels().map((channel) => channel.name)
        ).toEqual(['Alpha Signal', 'Middle News', 'Zulu Vision']);

        component.setGroupChannelSortMode('name-desc');
        fixture.detectChanges();
        expect(
            component.selectedGroupChannels().map((channel) => channel.name)
        ).toEqual(['Zulu Vision', 'Middle News', 'Alpha Signal']);
    });

    it('prefers the active channel group for initial selection', () => {
        setInputs({ activeChannelUrl: worldUpdate.url });

        expect(component.selectedGroupKey()).toBe('News');
        expect(component.selectedGroup()?.key).toBe('News');
    });

    it('keeps the first grouped-channel match for duplicate active channel URLs', () => {
        const movieMirror = createChannel(
            'mirror-1',
            'Movie Mirror',
            'http://example.com/shared-stream.m3u8',
            'Movies'
        );
        const sportsMirror = createChannel(
            'mirror-2',
            'Sports Mirror',
            'http://example.com/shared-stream.m3u8',
            'Sports'
        );

        setInputs({
            activeChannelUrl: 'http://example.com/shared-stream.m3u8',
            groupedChannels: {
                Movies: [movieMirror],
                Sports: [sportsMirror],
            },
        });

        expect(component.activeChannelGroupKey()).toBe('Movies');
        expect(component.selectedGroupKey()).toBe('Movies');
    });

    it('reports the shown group for auto-selection and manual clicks', () => {
        const selected: Array<string | null> = [];
        component.selectedGroupChange.subscribe((key) => selected.push(key));

        setInputs({ activeChannelUrl: worldUpdate.url });
        expect(selected).toEqual(['News']);

        component.selectGroup('Movies');
        fixture.detectChanges();
        expect(selected).toEqual(['News', 'Movies']);

        // Re-selecting the shown group is not a change.
        component.selectGroup('Movies');
        fixture.detectChanges();
        expect(selected).toEqual(['News', 'Movies']);
    });

    it('retains a visible manual selection and falls back to the first visible group', () => {
        component.selectGroup('Movies');
        fixture.detectChanges();

        setInputs({
            activeChannelUrl: sportsCenter.url,
            searchTerm: 'movie',
        });
        expect(component.selectedGroupKey()).toBe('Movies');

        setInputs({
            activeChannelUrl: sportsCenter.url,
            searchTerm: 'science',
        });
        expect(component.selectedGroupKey()).toBe('Series');
    });

    it('switches selection to the active channel group when playback changes', () => {
        component.selectGroup('Movies');
        fixture.detectChanges();

        setInputs({ activeChannelUrl: sportsCenter.url });
        expect(component.selectedGroupKey()).toBe('Sports');

        setInputs({ activeChannelUrl: scienceNow.url });
        expect(component.selectedGroupKey()).toBe('Series');
    });

    it('pins the groups rail and leaves the sidebar width alone in compact mode', () => {
        // Inside the 400px fullscreen panel a rail the user once dragged to
        // 320px would leave the channel pane unusable, so the panel instance
        // neither reads nor writes the sidebar's persisted width.
        localStorage.setItem('m3u-groups-nav-width', '320');
        // The rail is sized once, when the resize directive initialises, so
        // the panel instance is created compact from the start — exactly as
        // the container binds it.
        fixture.destroy();
        fixture = TestBed.createComponent(GroupsViewComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('compact', true);
        setInputs();
        const sidebarWidthRequested = jest.fn();
        component.sidebarWidthRequested.subscribe(sidebarWidthRequested);

        const rail = fixture.nativeElement.querySelector(
            'aside.groups-nav-panel'
        ) as HTMLElement;
        expect(rail.classList.contains('groups-nav-panel--compact')).toBe(true);
        expect(rail.style.width).toBe('148px');
        expect(localStorage.getItem('m3u-groups-nav-width')).toBe('320');

        component.onGroupsNavWidthChange(300);
        component.onGroupsNavResizeEnd(300);
        expect(sidebarWidthRequested).not.toHaveBeenCalled();

        localStorage.removeItem('m3u-groups-nav-width');
        localStorage.removeItem('m3u-groups-nav-width-fullscreen');
    });

    it('keeps group selection behavior unchanged when channel sort mode changes', () => {
        component.setGroupChannelSortMode('name-asc');
        component.selectGroup('Movies');
        fixture.detectChanges();

        setInputs({ activeChannelUrl: sportsCenter.url });

        expect(component.selectedGroupKey()).toBe('Sports');
        expect(component.filteredGroups().map((group) => group.key)).toEqual([
            'Movies',
            'News',
            'Series',
            'Sports',
        ]);
    });

    it('matches group titles as full-group results and channel names as filtered results', () => {
        setInputs({ searchTerm: 'news' });

        expect(component.filteredGroups()).toEqual([
            expect.objectContaining({
                count: 2,
                key: 'News',
                titleMatches: true,
            }),
        ]);
        expect(
            component.selectedGroupChannels().map((channel) => channel.name)
        ).toEqual(['World Update', 'Daily Bulletin']);

        setInputs({ searchTerm: 'update' });

        expect(component.filteredGroups()).toEqual([
            expect.objectContaining({
                count: 1,
                key: 'News',
                titleMatches: false,
            }),
        ]);
        expect(
            component.selectedGroupChannels().map((channel) => channel.name)
        ).toEqual(['World Update']);
    });

    // The lock of the cause (5-DIRECT-F5): each letter typed read and folded
    // the name of every channel of every group again.
    it('reads each channel once, however many letters are typed', () => {
        let reads = 0;
        const counted = (id: string, name: string, group: string): Channel =>
            Object.defineProperty(
                createChannel(id, name, `http://example.com/${id}`, group),
                'name',
                {
                    get: () => {
                        reads += 1;
                        return name;
                    },
                }
            );
        fixture.componentRef.setInput('groupedChannels', {
            Cuisine: [counted('c1', 'TF1 Recettes', 'Cuisine')],
            Info: [
                counted('i1', 'TF1 Info', 'Info'),
                counted('i2', 'LCI', 'Info'),
            ],
        });
        const type = (term: string) => {
            fixture.componentRef.setInput('searchTerm', term);
            return component
                .filteredGroups()
                .map((group) => group.channels.map((channel) => channel.id));
        };

        expect(type('t')).toEqual([['c1'], ['i1']]);
        const afterFirstLetter = reads;
        expect(afterFirstLetter).toBeGreaterThan(0);

        expect(type('tf')).toEqual([['c1'], ['i1']]);
        expect(type('tf1 r')).toEqual([['c1']]);
        expect(reads).toBe(afterFirstLetter);
    });

    // 3R-M3U-GROUPE-NOM-CHANGE-PAR-TITLECASE-F4 (20 Dec 2026): « Sports
    // d'hiver » read « Sports D'hiver », and « SPORT FR » « Sport Fr ».
    it("writes a group's name as the list does, in the rail and at its head", () => {
        setInputs({
            activeChannelUrl: undefined,
            groupedChannels: {
                'SPORT FR': [sportsCenter],
                "Sports d'hiver": [matchNight],
            },
        });
        component.selectGroup("Sports d'hiver");
        fixture.detectChanges();
        const page = fixture.nativeElement as HTMLElement;

        expect(
            Array.from(page.querySelectorAll('.nav-item-label'), (label) =>
                label.textContent?.trim()
            )
        ).toEqual(['SPORT FR', "Sports d'hiver"]);
        expect(page.querySelector('.category-title')?.textContent?.trim()).toBe(
            "Sports d'hiver"
        );
    });

    it('filters hidden groups from the rail and selected pane', () => {
        setInputs({
            activeChannelUrl: worldUpdate.url,
            hiddenGroupTitles: ['News', 'Sports'],
        });

        expect(component.filteredGroups().map((group) => group.key)).toEqual([
            'Movies',
            'Series',
        ]);
        expect(component.selectedGroupKey()).toBe('Movies');
        expect(
            component.selectedGroupChannels().map((channel) => channel.name)
        ).toEqual(['Movie Classic']);
    });

    it('opens the manage-groups dialog with all groups and emits updated hidden titles on save', async () => {
        const hiddenGroupTitlesChanged = jest.fn();
        component.hiddenGroupTitlesChanged.subscribe(hiddenGroupTitlesChanged);
        dialog.open.mockReturnValue({
            afterClosed: () => of({ hiddenGroupTitles: ['News', 'Sports'] }),
        });

        await component.openGroupManagement();

        expect(dialog.open).toHaveBeenCalledWith(
            GroupManagementDialogComponent,
            expect.objectContaining({
                data: expect.objectContaining({
                    hiddenGroupTitles: [],
                    groups: expect.arrayContaining([
                        { key: 'Movies', count: 1 },
                        { key: 'News', count: 2 },
                        { key: 'Series', count: 1 },
                        { key: 'Sports', count: 2 },
                    ]),
                }),
                // As « Catégories à afficher » (workspace-context-panel).
                maxHeight: '82vh',
                maxWidth: '92vw',
                width: '480px',
                panelClass: 'group-management-panel',
            })
        );
        expect(hiddenGroupTitlesChanged).toHaveBeenCalledWith([
            'News',
            'Sports',
        ]);
    });

    it('drops the manage-groups result once another playlist is open', () => {
        const hiddenGroupTitlesChanged = jest.fn();
        component.hiddenGroupTitlesChanged.subscribe(hiddenGroupTitlesChanged);
        fixture.componentRef.setInput('playlistId', 'playlist-a');
        fixture.detectChanges();
        const closed = new Subject<unknown>();
        dialog.open.mockReturnValue({ afterClosed: () => closed });

        component.openGroupManagement();
        fixture.componentRef.setInput('playlistId', 'playlist-b');
        closed.next({ hiddenGroupTitles: [] });

        expect(hiddenGroupTitlesChanged).not.toHaveBeenCalled();
    });

    // The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): no PIN
    // before the dialog, no locked-groups row, no right-click lock menu.
    it('shows the empty state, with no locked-groups row, when there are no groups', () => {
        fixture.componentRef.setInput('groupedChannels', {});
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.groups-view-empty-state')
        ).not.toBeNull();
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="groups-locked-row"]'
            )
        ).toBeNull();
    });

    it('leaves a right-click on a group to the browser', () => {
        const group = fixture.nativeElement.querySelector(
            '.group-nav-item'
        ) as HTMLButtonElement;
        const event = new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
        });

        group.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(false);
    });

    it('drops the selected-group header in compact mode but keeps the groups rail header', () => {
        fixture.componentRef.setInput('showHeader', false);
        fixture.detectChanges();

        expect(component.selectedGroupKey()).not.toBeNull();
        expect(
            fixture.nativeElement.querySelector('.groups-content-header')
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector('.groups-nav-header')
        ).not.toBeNull();
        expect(
            fixture.nativeElement.querySelector('.groups-channels-viewport')
        ).not.toBeNull();
    });

    it('toggles the inline group search from the header action and filters the visible groups', () => {
        const searchButton = fixture.nativeElement.querySelector(
            '.groups-nav-action--search'
        ) as HTMLButtonElement;

        searchButton.click();
        fixture.detectChanges();

        const searchInput = fixture.nativeElement.querySelector(
            '.groups-nav-search input'
        ) as HTMLInputElement | null;

        expect(searchInput).not.toBeNull();

        searchInput!.value = 'spo';
        searchInput!.dispatchEvent(new Event('input'));
        fixture.detectChanges();

        expect(component.filteredGroups().map((group) => group.key)).toEqual([
            'Sports',
        ]);
        expect(component.selectedGroupKey()).toBe('Sports');

        searchButton.click();
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.groups-nav-search input')
        ).toBeNull();
        expect(component.filteredGroups().map((group) => group.key)).toEqual([
            'Movies',
            'News',
            'Series',
            'Sports',
        ]);
    });

    it('emits channel and favorite events from the selected group pane', () => {
        const channelSelected = jest.fn();
        const favoriteToggled = jest.fn();
        const clickEvent = new MouseEvent('click');

        component.channelSelected.subscribe(channelSelected);
        component.favoriteToggled.subscribe(favoriteToggled);

        component.onChannelClick(movieClassic);
        component.onFavoriteToggle(movieClassic, clickEvent);

        expect(channelSelected).toHaveBeenCalledWith(movieClassic);
        expect(favoriteToggled).toHaveBeenCalledWith({
            channel: movieClassic,
            event: clickEvent,
        });
    });

    it('positions the context menu at the viewport click and opens channel details from the selected group pane', async () => {
        const openMenuSpy = jest
            .spyOn(component.channelContextMenu(), 'open')
            .mockImplementation();

        component.onChannelContextMenu(movieClassic, {
            clientX: 212,
            clientY: 264,
        } as MouseEvent);
        await Promise.resolve();

        expect(component.contextMenuChannel()).toBe(movieClassic);
        expect(openMenuSpy).toHaveBeenCalledWith(
            expect.objectContaining({ clientX: 212, clientY: 264 })
        );

        component.openChannelDetails();

        expect(dialog.open).toHaveBeenCalledWith(
            ChannelDetailsDialogComponent,
            expect.objectContaining({
                data: movieClassic,
                maxWidth: 'calc(100vw - 32px)',
                width: '560px',
            })
        );
    });

    it('emits total sidebar width requests while resizing the groups rail', () => {
        const requested = jest.fn();
        const committed = jest.fn();
        let contentWidth = 252;

        component.sidebarWidthRequested.subscribe(requested);
        component.sidebarWidthRequestEnded.subscribe(committed);

        const contentPanel = fixture.nativeElement.querySelector(
            '.groups-content-panel'
        ) as HTMLElement;

        jest.spyOn(contentPanel, 'getBoundingClientRect').mockImplementation(
            () =>
                ({
                    bottom: 0,
                    height: 0,
                    left: 0,
                    right: 0,
                    top: 0,
                    width: contentWidth,
                    x: 0,
                    y: 0,
                    toJSON: () => ({}),
                }) as DOMRect
        );

        component.onGroupsNavResizeStart();
        contentWidth = 120;

        component.onGroupsNavWidthChange(260);
        component.onGroupsNavResizeEnd(260);

        expect(requested).toHaveBeenCalledWith(512);
        expect(committed).toHaveBeenCalledWith(512);
    });

    it('keeps the layout visible for searches without matches', () => {
        setInputs({ searchTerm: 'zzz' });

        const layout = fixture.nativeElement.querySelector(
            '.groups-view-layout'
        ) as HTMLElement | null;
        const emptyState = fixture.nativeElement.querySelector(
            '.groups-content-empty-state'
        ) as HTMLElement | null;
        const manageButton = fixture.nativeElement.querySelector(
            '.groups-nav-action--manage'
        ) as HTMLButtonElement | null;

        expect(layout).not.toBeNull();
        expect(emptyState).not.toBeNull();
        expect(emptyState?.textContent).toContain('CHANNELS.NO_SEARCH_RESULTS');
        expect(manageButton).not.toBeNull();
    });

    it('renders the empty-category state when no grouped channels exist', () => {
        setInputs({ groupedChannels: {} });

        const emptyState = fixture.nativeElement.querySelector(
            '.groups-view-empty-state'
        ) as HTMLElement | null;

        expect(emptyState).not.toBeNull();
        expect(emptyState?.textContent).toContain(
            'PORTALS.ERROR_VIEW.EMPTY_CATEGORY.TITLE'
        );
    });

    describe('groups rail scrolling', () => {
        const scrollToMock = (): jest.Mock =>
            HTMLElement.prototype.scrollTo as unknown as jest.Mock;

        function mockRailGeometry(rowTops: number[]): {
            container: HTMLElement;
            rows: HTMLElement[];
        } {
            const container = fixture.nativeElement.querySelector(
                '.groups-nav-list'
            ) as HTMLElement;
            Object.defineProperties(container, {
                clientHeight: { value: 400 },
                scrollHeight: { value: 3000 },
            });
            container.scrollTop = 500;
            container.getBoundingClientRect = () =>
                new DOMRect(0, 100, 200, 400);
            const rows = Array.from(
                container.querySelectorAll<HTMLElement>('[data-group-key]')
            );
            rows.forEach((row, index) => {
                row.getBoundingClientRect = () =>
                    new DOMRect(0, rowTops[index] ?? 150, 200, 40);
            });
            return { container, rows };
        }

        it('only stops any in-flight scroll when the clicked group is already fully visible', async () => {
            fixture.detectChanges();
            await fixture.whenStable();
            const { rows } = mockRailGeometry([150, 250, 350, 450]);
            scrollToMock().mockClear();

            component.selectGroup(rows[1].dataset['groupKey'] as string);
            fixture.detectChanges();
            await fixture.whenStable();

            expect(scrollToMock()).toHaveBeenCalledWith({
                behavior: 'instant',
                top: 500,
            });
            expect(scrollToMock()).not.toHaveBeenCalledWith(
                expect.objectContaining({ behavior: 'smooth' })
            );
        });

        it('reveals the group again after the selection clears and returns (search with no matches, then cleared)', async () => {
            fixture.detectChanges();
            await fixture.whenStable();
            const { container, rows } = mockRailGeometry([150, 250, 350, 2200]);
            const key = rows[3].dataset['groupKey'] as string;
            scrollToMock().mockClear();

            component.selectGroup(key);
            fixture.detectChanges();
            await fixture.whenStable();
            expect(scrollToMock()).toHaveBeenCalledWith({
                behavior: 'smooth',
                top: 2420,
            });

            // A search with no matches clears the selection and the rows;
            // the rail's scroll position collapses with them.
            scrollToMock().mockClear();
            component.selectedGroupKey.set(null);
            fixture.detectChanges();
            await fixture.whenStable();
            container.scrollTop = 0;

            component.selectGroup(key);
            fixture.detectChanges();
            await fixture.whenStable();

            expect(scrollToMock()).toHaveBeenCalledWith({
                behavior: 'smooth',
                top: 1920,
            });
        });

        it('centres the selected group when it is off-screen', async () => {
            fixture.detectChanges();
            await fixture.whenStable();
            const { rows } = mockRailGeometry([150, 250, 350, 2200]);
            scrollToMock().mockClear();

            component.selectGroup(rows[3].dataset['groupKey'] as string);
            fixture.detectChanges();
            await fixture.whenStable();

            expect(scrollToMock()).toHaveBeenCalledWith({
                behavior: 'smooth',
                top: 2420,
            });
        });
    });

    describe('the groups alone, their channels shown as tiles', () => {
        beforeEach(() => {
            fixture.componentRef.setInput('railOnly', true);
            fixture.detectChanges();
        });

        it('shows the groups and their tools, not the list', () => {
            const root = fixture.nativeElement as HTMLElement;
            expect(root.querySelectorAll('.group-nav-item')).toHaveLength(4);
            expect(root.querySelector('.groups-nav-action--manage')).not.toBe(
                null
            );
            expect(root.querySelector('.groups-content-panel')).toBeNull();
            expect(
                root.querySelector('.groups-nav-panel')?.classList
            ).toContain('groups-nav-panel--alone');

            fixture.componentRef.setInput('railOnly', false);
            fixture.detectChanges();
            expect(root.querySelector('.groups-content-panel')).not.toBeNull();
        });

        it('never resizes the list kept for when a channel plays', () => {
            const asked: number[] = [];
            component.sidebarWidthRequested.subscribe((w) => asked.push(w));
            component.sidebarWidthRequestEnded.subscribe((w) => asked.push(w));
            component.onGroupsNavResizeStart();
            component.onGroupsNavWidthChange(300);
            component.onGroupsNavResizeEnd(300);
            expect(asked).toEqual([]);
        });
    });

    it('goes back to the group’s tiles from the channel that plays', () => {
        const back = (): HTMLButtonElement | null =>
            fixture.nativeElement.querySelector('.groups-content-back');
        expect(back()).toBeNull();

        setInputs({ activeChannelUrl: worldUpdate.url });
        const asked = jest.fn();
        component.tilesRequested.subscribe(asked);
        back()?.click();
        expect(asked).toHaveBeenCalledTimes(1);
    });

    it('follows the sort the tiles chose', () => {
        TestBed.inject(GroupChannelsSortService).set('name-desc');
        expect(component.groupChannelSortMode()).toBe('name-desc');
    });

    it('keeps the manage action visible when all groups are hidden', () => {
        setInputs({
            hiddenGroupTitles: ['Movies', 'News', 'Series', 'Sports'],
        });

        const layout = fixture.nativeElement.querySelector(
            '.groups-view-layout'
        ) as HTMLElement | null;
        const emptyState = fixture.nativeElement.querySelector(
            '.groups-content-empty-state'
        ) as HTMLElement | null;
        const manageButton = fixture.nativeElement.querySelector(
            '.groups-nav-action--manage'
        ) as HTMLButtonElement | null;

        expect(layout).not.toBeNull();
        expect(emptyState?.textContent).toContain('CHANNELS.NO_VISIBLE_GROUPS');
        expect(manageButton).not.toBeNull();
    });
});
