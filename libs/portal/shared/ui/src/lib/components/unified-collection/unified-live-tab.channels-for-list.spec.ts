import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateModule } from '@ngx-translate/core';
import {
    collectionEpgKey,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import {
    StreamResolverService,
    UnifiedRecentDataService,
} from '@iptvnator/portal/shared/data-access';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { VideoPlayer } from '@iptvnator/shared/interfaces';
import { UnifiedLiveTabComponent } from './unified-live-tab.component';
import { buildLiveItem, buildProgram } from './unified-live-tab.spec-data';

/**
 * Focused spec for the `channelsForList` row mapping and for what each row
 * says is on now — kept separate from the main layout spec, which sits at the
 * max-lines test budget.
 */
describe('UnifiedLiveTabComponent channelsForList', () => {
    let fixture: ComponentFixture<UnifiedLiveTabComponent>;
    const epgOffsetMinutes = signal(0);
    const loadEpgForItems = jest.fn();
    const runtime = { supportsEpg: false, supportsProviderEpg: false };

    beforeEach(async () => {
        epgOffsetMinutes.set(0);
        loadEpgForItems.mockReset().mockResolvedValue(new Map());
        runtime.supportsProviderEpg = false;
        await TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot(), UnifiedLiveTabComponent],
            providers: [
                {
                    provide: StreamResolverService,
                    useValue: {
                        resolveLiveDetail: jest.fn(),
                        loadEpgForItems,
                    },
                },
                {
                    provide: UnifiedRecentDataService,
                    useValue: { recordLivePlayback: jest.fn() },
                },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                {
                    provide: SettingsStore,
                    useValue: {
                        player: signal(VideoPlayer.Html5Player),
                        stripCountryPrefix: signal(false),
                        resolvedEpgViewMode: signal('timeline'),
                        resolvedEpgOffsetMinutes: epgOffsetMinutes,
                    },
                },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
            ],
        })
            .overrideComponent(UnifiedLiveTabComponent, {
                set: { template: '' },
            })
            .compileComponents();

        fixture = TestBed.createComponent(UnifiedLiveTabComponent);
    });

    afterEach(() => fixture.destroy());

    it('passes the archive fields through to the sidebar rows', () => {
        const item: UnifiedCollectionItem = {
            uid: 'xtream::pl-1::42',
            name: 'Archive Channel',
            contentType: 'live',
            sourceType: 'xtream',
            playlistId: 'pl-1',
            playlistName: 'Portal One',
            logo: null,
            posterUrl: null,
            xtreamId: 42,
            tvArchive: 1,
            tvArchiveDuration: 5,
            addedAt: '2026-04-30T12:00:00.000Z',
            position: 0,
        };
        fixture.componentRef.setInput('items', [item]);
        fixture.detectChanges();

        const row = fixture.componentInstance.channelsForList()[0];
        expect(row.tvArchive).toBe(1);
        expect(row.tvArchiveDuration).toBe(5);
    });

    it('normalises absent archive fields to null', () => {
        const item = {
            uid: 'm3u::pl-2::chan',
            name: 'Plain Channel',
            contentType: 'live',
            sourceType: 'm3u',
            playlistId: 'pl-2',
            playlistName: 'Playlist Two',
            logo: null,
            posterUrl: null,
            addedAt: '2026-04-30T12:00:00.000Z',
            position: 0,
        } as UnifiedCollectionItem;
        fixture.componentRef.setInput('items', [item]);
        fixture.detectChanges();

        const row = fixture.componentInstance.channelsForList()[0];
        expect(row.tvArchive).toBeNull();
        expect(row.tvArchiveDuration).toBeNull();
    });

    it('offers a row still flagged radio in the fullscreen panel like any channel — Aurora has no radio', () => {
        // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28): no audio player
        // replaces app-web-player-view any more, so such a row keeps
        // fullscreen like every other live row.
        const base = {
            contentType: 'live',
            sourceType: 'm3u',
            playlistId: 'pl-1',
            playlistName: 'Playlist One',
            logo: null,
            posterUrl: null,
            addedAt: '2026-04-30T12:00:00.000Z',
            position: 0,
        };
        const video = {
            ...base,
            uid: 'm3u::pl-1::tv',
            name: 'Video Channel',
            radio: 'false',
        } as UnifiedCollectionItem;
        const radio = {
            ...base,
            uid: 'm3u::pl-1::fm',
            name: 'Sample FM',
            radio: 'true',
        } as UnifiedCollectionItem;
        fixture.componentRef.setInput('items', [video, radio]);
        fixture.detectChanges();

        const component = fixture.componentInstance;
        expect(component.channelsForList()).toHaveLength(2);
        expect(
            component.fullscreenPanelChannels().map((row) => row.uid)
        ).toEqual([video.uid, radio.uid]);
    });

    // 5-FAVORIS-EMISSION-FINIE-RESTE-F8: it stayed until the page was left.
    it('shows what follows on a row as its programme ends', async () => {
        const ending = buildProgram('Ending');
        const following = {
            ...buildProgram('Following'),
            start: ending.stop,
            stop: '2026-03-26T13:00:00.000Z',
        };
        const item = buildLiveItem('xtream');
        const key = collectionEpgKey(item) as string;
        loadEpgForItems
            .mockResolvedValueOnce(new Map([[key, ending]]))
            .mockResolvedValueOnce(new Map([[key, following]]));
        runtime.supportsProviderEpg = true;
        // Shown an hour later: it ends an hour after the time the guide says.
        epgOffsetMinutes.set(60);
        jest.useFakeTimers({
            now: Date.parse(ending.stop) + 60 * 60_000 - 42_000,
        });
        try {
            fixture.destroy();
            fixture = TestBed.createComponent(UnifiedLiveTabComponent);
            fixture.componentRef.setInput('items', [item]);
            fixture.componentRef.setInput('mode', 'favorites');
            const titleAfter = async (ms: number) => {
                fixture.detectChanges();
                await jest.advanceTimersByTimeAsync(ms);
                return fixture.componentInstance.epgMap().get(key)?.title;
            };

            expect(await titleAfter(41_000)).toBe('Ending');
            expect(await titleAfter(1_000)).toBe('Following');
        } finally {
            jest.useRealTimers();
        }
    });
});
