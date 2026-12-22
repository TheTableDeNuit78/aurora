import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    type DownloadItem,
    DownloadsService,
    PlaylistsService,
    type RecordingItem,
    RecordingsService,
    SettingsStore,
} from '@iptvnator/services';
import {
    PORTAL_SHELL_ACTIONS,
    PortalCollectionContextService,
} from '@iptvnator/portal/shared/util';
import type {
    Playlist,
    ScheduledRecording,
} from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { BehaviorSubject } from 'rxjs';
import { DownloadLibraryNavigationService } from './download-library-navigation.service';
import { DownloadManagerActionsService } from './download-manager-actions.service';
import { DownloadsComponent } from './downloads.component';
import { RecordingManagerActionsService } from './recording-manager-actions.service';

// T17 (Hugo, 18 Nov 2026 at 02:43; 19 Nov at 19:14): the bar's
// « Enregistrements » tab (`?filter=recording`) is the old Aurora's
// Recordings screen — its title alone, no folder, no throughput, no chips,
// then one column of rows (`notes/ecrans-ancien/enregistrements.md`). The
// other chips keep the Downloads page as it was.

function recording(
    id: number,
    overrides: Partial<RecordingItem> = {}
): RecordingItem {
    return {
        id,
        status: 'completed',
        filePath: `/recordings/${id}.ts`,
        channelName: `Channel ${id}`,
        startedAt: `2026-11-1${id}T21:00:00Z`,
        endedAt: `2026-11-1${id}T21:58:00Z`,
        fileAvailability: 'available',
        playlistId: 'playlist-a',
        ...overrides,
    };
}

describe('DownloadsComponent — the Recordings tab', () => {
    let fixture: ComponentFixture<DownloadsComponent>;
    let queryParams: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
    let recordings: ReturnType<typeof signal<RecordingItem[]>>;
    let stopRecording: jest.Mock;
    let navigate: jest.Mock;

    const success = async () => ({ success: true });

    async function open(
        filter: string,
        items: RecordingItem[],
        scheduled: ScheduledRecording[] = []
    ) {
        queryParams = new BehaviorSubject(convertToParamMap({ filter }));
        recordings = signal(items);
        stopRecording = jest.fn(success);
        navigate = jest.fn(async () => true);
        await TestBed.configureTestingModule({
            imports: [
                DownloadsComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: ActivatedRoute,
                    useValue: {
                        paramMap: new BehaviorSubject(convertToParamMap({})),
                        queryParamMap: queryParams.asObservable(),
                        snapshot: {
                            params: {},
                            paramMap: convertToParamMap({}),
                            queryParamMap: queryParams.value,
                        },
                    },
                },
                {
                    provide: Router,
                    useValue: { url: '/workspace/downloads', navigate },
                },
                {
                    provide: DownloadsService,
                    useValue: {
                        downloads: signal<DownloadItem[]>([]),
                        downloadFolder: signal('/downloads'),
                        isAvailable: signal(true),
                        isLoadingDownloads: signal(false),
                        hasLoadedDownloads: signal(true),
                        loadDownloads: jest.fn(async () => undefined),
                        formatBytes: (bytes: number) => `${bytes} B`,
                        throughput: {
                            snapshot: signal({
                                rate: 0,
                                busy: false,
                                activeCount: 0,
                                history: [],
                                capacity: 180,
                                sessionBytes: 0,
                                record: 0,
                            }),
                            line: () => ({ rate: 0, remainingSeconds: null }),
                        },
                    },
                },
                {
                    provide: RecordingsService,
                    useValue: {
                        recordings,
                        scheduled: signal(scheduled),
                        cancelScheduled: jest.fn(async () => true),
                        isAvailable: signal(true),
                        loadRecordings: jest.fn(async () => undefined),
                        stopRecording,
                        removeRecording: jest.fn(success),
                        playFile: jest.fn(success),
                        revealFile: jest.fn(success),
                    },
                },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getAllPlaylists: () =>
                            new BehaviorSubject<Playlist[]>([
                                { _id: 'playlist-a', title: 'A' } as Playlist,
                            ]),
                    },
                },
                { provide: DialogService, useValue: {} },
                { provide: MatDialog, useValue: {} },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                {
                    provide: SettingsStore,
                    useFactory: () => ({ recordingFolder: signal('') }),
                },
                {
                    provide: PORTAL_SHELL_ACTIONS,
                    useValue: { openAddPlaylistDialog: jest.fn() },
                },
                PortalCollectionContextService,
            ],
        })
            .overrideComponent(DownloadsComponent, {
                set: {
                    providers: [
                        {
                            provide: DownloadLibraryNavigationService,
                            useValue: {},
                        },
                        DownloadManagerActionsService,
                        RecordingManagerActionsService,
                    ],
                },
            })
            .compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            DOWNLOADS: {
                TITLE: 'Downloads',
                RECORDINGS: 'Recordings',
                RECORDINGS_LIST: { STOP: 'Stop' },
            },
        });
        translate.use('en');
        fixture = TestBed.createComponent(DownloadsComponent);
        fixture.detectChanges();
        TestBed.flushEffects();
        fixture.detectChanges();
    }

    const root = () => fixture.nativeElement as HTMLElement;
    const count = (selector: string) =>
        root().querySelectorAll(selector).length;
    const title = () =>
        root().querySelector('#downloads-title')?.textContent?.trim();

    afterEach(() => fixture?.destroy());

    it('shows the old screen: « Recordings » alone, then one column of rows', async () => {
        await open('recording', [
            recording(1, { status: 'recording', endedAt: undefined }),
            recording(2),
        ]);

        expect(title()).toBe('Recordings');
        expect(count('[data-test-id="downloads-folder"]')).toBe(0);
        expect(count('[data-test-id="downloads-change-folder"]')).toBe(0);
        expect(count('app-download-throughput-panel')).toBe(0);
        expect(count('[data-test-id="downloads-filters"]')).toBe(0);
        expect(
            count('app-recording-list [data-test-id^="recording-row-"]')
        ).toBe(2);
        for (const old of [
            'app-recording-queue',
            'app-recording-library',
            'app-download-queue',
        ]) {
            expect(count(old)).toBe(0);
        }
    });

    it('says how to record under the same lone title when nothing is recorded', async () => {
        await open('recording', []);

        expect(title()).toBe('Recordings');
        expect(count('app-recordings-empty')).toBe(1);
        expect(count('app-download-throughput-panel')).toBe(0);
        expect(count('[data-test-id="downloads-filters"]')).toBe(0);
    });

    it('lists a programme scheduled from the guide instead of the empty screen, only in this tab', async () => {
        const programme: ScheduledRecording = {
            id: 'a',
            state: 'scheduled',
            channelName: 'Arte',
            programTitle: 'Le grand voyage',
            programStart: '2026-11-21T20:00:00Z',
            programStop: '2026-11-21T21:00:00Z',
            captureStart: '2026-11-21T19:59:00Z',
            captureStop: '2026-11-21T21:02:00Z',
        };
        await open('recording', [], [programme]);

        expect(count('app-recordings-empty')).toBe(0);
        expect(count('[data-test-id="downloads-empty"]')).toBe(0);
        expect(
            count('app-recording-list [data-test-id="scheduled-row-a"]')
        ).toBe(1);

        fixture.destroy();
        TestBed.resetTestingModule();
        await open('all', [], [programme]);
        // Not a file yet: the Downloads page neither lists nor counts it.
        expect(count('[data-test-id="scheduled-row-a"]')).toBe(0);
        expect(count('[data-test-id="downloads-empty"]')).toBe(1);
    });

    it('keeps the Downloads page as it was on the other chips', async () => {
        await open('all', [
            recording(1, { status: 'recording', endedAt: undefined }),
        ]);

        expect(title()).toBe('Downloads');
        expect(count('[data-test-id="downloads-folder"]')).toBe(1);
        expect(count('app-download-throughput-panel')).toBe(1);
        expect(count('[data-test-id="downloads-filters"]')).toBe(1);
        expect(count('app-recording-queue')).toBe(1);
        expect(count('app-recording-list')).toBe(0);
    });

    it('runs the rows through the recordings actions and opens their detail', async () => {
        await open('recording', [
            recording(1, { status: 'recording', endedAt: undefined }),
            recording(2),
        ]);

        (
            root().querySelector(
                '[data-test-id="recording-row-1"] [data-test-action="stop-recording"]'
            ) as HTMLButtonElement
        ).click();
        await fixture.whenStable();
        expect(stopRecording).toHaveBeenCalledWith(1);

        (
            root().querySelector(
                '[data-test-id="recording-row-2"] .recording-list__title'
            ) as HTMLButtonElement
        ).click();
        // The detail keeps `filter=recording`: the bar lights
        // « Enregistrements » on it, not « Téléchargements ».
        expect(navigate).toHaveBeenCalledWith(
            ['/workspace', 'downloads', 'recording', '2'],
            {
                queryParams: { filter: 'recording' },
                state: { returnUrl: '/workspace/downloads' },
            }
        );
    });
});
