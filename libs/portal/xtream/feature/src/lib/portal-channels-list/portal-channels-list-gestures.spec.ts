import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { NEVER, Subject, of } from 'rxjs';
import {
    EpgQueueService,
    FavoritesService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { EpgMappingDialogComponent } from '@iptvnator/ui/components';
import { eachRowItsLine } from '../live-stream-layout/live-lines.test-fixture';
import { PortalChannelsListComponent } from './portal-channels-list.component';

// What each gesture on the list costs, apart from
// `portal-channels-list.component.spec.ts`: that file is at its 1,200 lines.
describe('PortalChannelsListComponent — its gestures', () => {
    const testWindow = window as unknown as { electron?: unknown };
    const originalElectron = testWindow.electron;
    let fixture: ComponentFixture<PortalChannelsListComponent>;
    const selectedChannels = signal<unknown[]>([]);
    const currentPlaylist = signal<unknown>(null);
    /** Every version of the category, which a search reads (idea 44). */
    const versionRows = signal<unknown[]>([]);
    const liveLines = signal(eachRowItsLine());
    const toggleFavorite = jest.fn().mockResolvedValue(true);
    const epgQueueService = {
        epgResult$: NEVER,
        getCached: jest.fn().mockReturnValue(null),
        enqueue: jest.fn().mockResolvedValue(undefined),
        invalidate: jest.fn(),
    };

    beforeEach(async () => {
        testWindow.electron = { platform: 'darwin' };
        selectedChannels.set([]);
        versionRows.set([]);
        liveLines.set(eachRowItsLine());
        currentPlaylist.set(null);
        toggleFavorite.mockClear();
        epgQueueService.invalidate.mockClear();

        await TestBed.configureTestingModule({
            imports: [
                PortalChannelsListComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: XtreamStore,
                    useValue: {
                        selectItemsFromSelectedCategory: selectedChannels,
                        liveVersionRows: versionRows,
                        liveLines,
                        getCategoriesBySelectedType: signal([]),
                        selectedItem: signal(null),
                        epgItems: signal([]),
                        selectedTypeContentLoading: signal(false),
                        selectedContentType: signal('live'),
                        currentPlaylist,
                        selectedCategoryId: signal(1),
                        setSelectedCategory: jest.fn(),
                        toggleFavorite,
                    },
                },
                {
                    provide: FavoritesService,
                    useValue: { getFavorites: () => of([]) },
                },
                { provide: EpgQueueService, useValue: epgQueueService },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsProviderEpg: true },
                },
                {
                    provide: SettingsStore,
                    useValue: { resolvedEpgOffsetMinutes: signal(0) },
                },
                {
                    provide: ActivatedRoute,
                    useValue: { snapshot: { params: {} } },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(PortalChannelsListComponent);
    });

    afterEach(() => {
        testWindow.electron = originalElectron;
    });

    // The lock of the cause (3R-FILTRES-PLI-LENTEUR-F5): each letter typed
    // used to read and fold the name of every channel again. The fullscreen
    // panel stamps this same list.
    it('reads each channel once, however many letters are typed', () => {
        let reads = 0;
        const counted = (xtream_id: number, title: string) => ({
            xtream_id,
            category_id: '1',
            get title() {
                reads += 1;
                return title;
            },
        });
        selectedChannels.set([
            counted(1, 'TF1'),
            counted(2, 'arte'),
            counted(3, 'TF1 Séries'),
        ]);
        fixture.componentRef.setInput('sortMode', 'name-asc');
        versionRows.set(selectedChannels());
        const type = (term: string) => {
            fixture.componentRef.setInput('searchTermInput', term);
            return fixture.componentInstance
                .filteredChannels()
                .map((channel) => channel.xtream_id);
        };

        expect(type('t')).toEqual([2, 1, 3]);
        const afterFirstLetter = reads;
        expect(afterFirstLetter).toBeGreaterThan(0);

        expect(type('tf')).toEqual([1, 3]);
        expect(type('tf1 s')).toEqual([3]);
        expect(reads).toBe(afterFirstLetter);
    });

    // The lock of the cause (the Direct's gestures, series 5): the window
    // waited for a database answer it only needs once closed.
    it('opens the guide window at the click, while the database has not answered, and refreshes the row only when its link changed', async () => {
        const answers: ((link: { epgChannelId: string } | null) => void)[] = [];
        testWindow.electron = {
            platform: 'darwin',
            getEpgMapping: () =>
                new Promise((resolve) => answers.push(resolve)),
        };
        const open = jest.spyOn(EpgMappingDialogComponent, 'open');
        const component = fixture.componentInstance;
        Object.defineProperty(component, 'supportsEpgMapping', { value: true });
        const channel = { title: 'TF1', xtream_id: 253 };
        currentPlaylist.set({ id: 'playlist-1' });
        selectedChannels.set([channel]);
        fixture.detectChanges();
        component.contextMenuChannel.set(channel);

        const link = async (before: string | null, after: string | null) => {
            const closed = new Subject<undefined>();
            open.mockClear();
            open.mockReturnValue({ afterClosed: () => closed } as never);
            component.openEpgMapping();
            expect(open).toHaveBeenCalledTimes(1);
            closed.next(undefined);
            for (const epgChannelId of [before, after]) {
                answers.shift()?.(epgChannelId ? { epgChannelId } : null);
                await new Promise((resolve) => setTimeout(resolve));
            }
        };

        await link(null, 'tf1.fr');
        expect(epgQueueService.invalidate.mock.calls).toEqual([[253]]);
        await link('tf1.fr', 'tf1.fr');
        expect(epgQueueService.invalidate).toHaveBeenCalledTimes(1);
        open.mockRestore();
    });

    // Idea 44: one row per channel, its version on a button.
    describe('one row per channel', () => {
        const hd = { title: 'CANAL+ HD', xtream_id: 50 };
        const fourK = { title: 'CANAL+ 4K', xtream_id: 51 };

        it('writes the version of a row on its button, plays the one its menu picks, and moves the star of the version that has it', async () => {
            liveLines.set(
                eachRowItsLine({
                    oneLine: signal(true),
                    qualityOf: (row) => (row.xtream_id === 50 ? 'HD' : null),
                    optionsOf: () => [
                        { row: fourK, quality: '4K', name: null },
                        { row: hd, quality: 'HD', name: null },
                    ],
                    starredOf: <T>() => fourK as unknown as T,
                })
            );
            selectedChannels.set([hd]);
            currentPlaylist.set({ id: 'playlist-1' });
            fixture.detectChanges();
            await fixture.whenStable();
            fixture.detectChanges();
            // jsdom gives the list no height: no row would be drawn.
            const viewport = fixture.componentInstance.viewport();
            Object.defineProperty(
                viewport?.elementRef.nativeElement,
                'clientHeight',
                { configurable: true, value: 520 }
            );
            viewport?.checkViewportSize();
            fixture.detectChanges();
            await fixture.whenStable();
            fixture.detectChanges();
            const picked = jest.fn();
            fixture.componentInstance.versionChosen.subscribe(picked);
            const button = fixture.nativeElement.querySelector(
                '[data-test-id="channel-version"]'
            ) as HTMLElement;
            expect(button.textContent?.trim()).toBe('HD');

            button.click();
            await Promise.resolve();
            fixture.detectChanges();
            const options = [
                ...document.querySelectorAll<HTMLElement>(
                    '[data-test-id="live-version-option"]'
                ),
            ];
            expect(
                options.map((option) => option.getAttribute('aria-checked'))
            ).toEqual(['false', 'true']);
            options[0].click();
            expect(picked).toHaveBeenCalledWith({ line: hd, row: fourK });

            const { favorites } = fixture.componentInstance;
            fixture.componentInstance.toggleFavorite(
                new MouseEvent('click'),
                hd
            );
            expect(favorites.has('live:50')).toBe(false);
            expect(toggleFavorite.mock.lastCall?.[0]).toBe(51);
        });

        it('finds a version that has no row of its own', () => {
            selectedChannels.set([hd]);
            versionRows.set([hd, fourK]);
            const found = () =>
                fixture.componentInstance
                    .filteredChannels()
                    .map((channel) => channel.xtream_id);

            expect(found()).toEqual([50]);
            fixture.componentRef.setInput('searchTermInput', 'canal+ 4k');
            expect(found()).toEqual([51]);
        });
    });
});
