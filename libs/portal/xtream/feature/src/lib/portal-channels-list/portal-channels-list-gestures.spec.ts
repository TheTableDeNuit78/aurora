import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { NEVER, of } from 'rxjs';
import {
    EpgQueueService,
    FavoritesService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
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
});
