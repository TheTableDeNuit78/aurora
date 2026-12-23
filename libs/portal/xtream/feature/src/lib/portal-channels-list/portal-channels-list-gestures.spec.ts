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
import { PortalChannelsListComponent } from './portal-channels-list.component';

// What each gesture on the list costs, apart from
// `portal-channels-list.component.spec.ts`: that file is at its 1,200 lines.
describe('PortalChannelsListComponent — its gestures', () => {
    const testWindow = window as unknown as { electron?: unknown };
    const originalElectron = testWindow.electron;
    let fixture: ComponentFixture<PortalChannelsListComponent>;
    const selectedChannels = signal<unknown[]>([]);
    const currentPlaylist = signal<unknown>(null);
    const epgQueueService = {
        epgResult$: NEVER,
        getCached: jest.fn().mockReturnValue(null),
        enqueue: jest.fn().mockResolvedValue(undefined),
        invalidate: jest.fn(),
    };

    beforeEach(async () => {
        testWindow.electron = { platform: 'darwin' };
        selectedChannels.set([]);
        currentPlaylist.set(null);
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
                        getCategoriesBySelectedType: signal([]),
                        selectedItem: signal(null),
                        epgItems: signal([]),
                        selectedTypeContentLoading: signal(false),
                        selectedContentType: signal('live'),
                        currentPlaylist,
                        selectedCategoryId: signal(1),
                        setSelectedCategory: jest.fn(),
                        toggleFavorite: jest.fn().mockResolvedValue(true),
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
});
