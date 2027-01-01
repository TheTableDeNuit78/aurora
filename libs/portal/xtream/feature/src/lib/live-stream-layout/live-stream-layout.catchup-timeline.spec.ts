import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
    LiveLayoutSidebarStateService,
    REPLAY_SILENT_MS,
} from '@iptvnator/portal/shared/util';
import { XtreamUrlService } from '@iptvnator/portal/xtream/data-access';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import { EpgArchiveDownloadService } from '@iptvnator/ui/epg';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import {
    epgItem,
    HOUR,
    playlist,
    sampleChannel,
    StubWebPlayerViewComponent,
} from './live-stream-layout-stubs.spec-data';
import { replayForms } from './replay-forms.spec-data';

/**
 * Catch-up programmes on the player's seek bar. Split from
 * `live-stream-layout.component.spec.ts`, which sits at the spec line cap.
 */
describe('LiveStreamLayoutComponent catch-up timeline segments', () => {
    let fixture: ComponentFixture<LiveStreamLayoutComponent>;
    let component: LiveStreamLayoutComponent;
    const { epgItems, runtime, restoreElectron } =
        setupLiveStreamLayoutNativeFixture();

    beforeEach(() => {
        fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        component = fixture.componentInstance;
        TestBed.inject(LiveLayoutSidebarStateService).setState(
            'portal',
            'expanded'
        );
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
        restoreElectron();
    });

    const webPlayer = () =>
        fixture.debugElement.query(By.directive(StubWebPlayerViewComponent))
            .componentInstance as StubWebPlayerViewComponent;

    it('returns focus to the workspace when the guide shortcut becomes disabled', () => {
        const main = document.createElement('main');
        main.className = 'workspace-content';
        main.tabIndex = -1;
        const shortcut = document.createElement('button');
        shortcut.dataset['testId'] = 'xtream-epg-guide';
        document.body.append(main, shortcut);
        main.append(fixture.nativeElement);
        try {
            shortcut.focus();
            // 3R-LECTEURS-P18F-2-3: the guide now docks over the app's own
            // player; stopping it takes the guide away, as a closed MPV/VLC
            // session once did.
            component.playLive(sampleChannel, true);
            fixture.detectChanges();
            component.guide.open();
            fixture.detectChanges();
            expect(component.guide.isOpen()).toBe(true);
            expect(document.activeElement).toBe(
                fixture.nativeElement.querySelector('.epg-guide-host')
            );
            shortcut.disabled = true;
            component['stopInlinePlayback']();
            fixture.detectChanges();

            expect(component.guide.isOpen()).toBe(false);
            expect(document.activeElement).toBe(main);
        } finally {
            shortcut.remove();
            main.remove();
        }
    });

    it('offers archive playback where provider catch-up can play', async () => {
        expect(component.archivePlaybackAvailable()).toBe(true);
        expect(component.archiveDownloadsAvailable()).toBe(true);

        // The phone keeps them too (6.5). Read once: a new layout, asked in
        // the app.
        fixture.destroy();
        fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        component = fixture.componentInstance;
        const app = globalThis as { AuroraPhone?: unknown };
        app.AuroraPhone = { tell: jest.fn(), downloads: {} };
        try {
            expect(component.archivePlaybackAvailable()).toBe(true);
            expect(component.archiveDownloadsAvailable()).toBe(true);

            // Nothing is asked of the provider while he watches: its
            // downloader has each address the programme may be at.
            epgItems.set([epgItem('Archived Show', 0, 1)]);
            component.playLive(sampleChannel, true);
            fixture.detectChanges();
            const [program] = component.controlledEpgPrograms();
            await component.onProgramActivated({
                type: 'download-catchup',
                program: { ...program },
            });
            const { start } = TestBed.inject(EpgArchiveDownloadService);
            const [[input, addresses]] = (start as jest.Mock).mock.calls;
            expect(await addresses()).toEqual([
                'https://example.com/timeshift.ts',
            ]);
            const { startTimestamp, stopTimestamp } = input.catchup;
            expect(stopTimestamp - startTimestamp).toBe(HOUR);
            expect(
                TestBed.inject(XtreamUrlService).catchupDownloadUrls
            ).toHaveBeenCalledWith(
                playlist.id,
                playlist,
                sampleChannel.xtream_id,
                startTimestamp,
                stopTimestamp,
                undefined
            );
        } finally {
            delete app.AuroraPhone;
        }
    });

    it('offers no archive playback or download where provider catch-up cannot play', () => {
        // The computed reads the flag once; build the layout after the flip.
        runtime.supportsProviderCatchUp = false;
        fixture.destroy();
        fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();

        expect(component.archivePlaybackAvailable()).toBe(false);
        expect(component.archiveDownloadsAvailable()).toBe(false);
    });

    it('draws the archive window programmes until live playback resumes', async () => {
        epgItems.set([
            epgItem('Morning News', -1, 0),
            epgItem('Archived Show', 0, 1),
            epgItem('Afternoon Film', 1, 3),
        ]);
        component.playLive(sampleChannel);
        fixture.detectChanges();
        expect(webPlayer().timelineSegments()).toBeNull();

        const archived: EpgProgram = {
            ...component.controlledEpgPrograms()[1],
        };
        await component.onProgramActivated({
            type: 'timeshift',
            program: archived,
        });
        fixture.detectChanges();

        // Xtream's timeshift URL requests exactly the programme.
        expect(webPlayer().timelineSegments()).toEqual([
            { startSeconds: 0, endSeconds: HOUR, title: 'Archived Show' },
        ]);

        component.playLive(sampleChannel);
        fixture.detectChanges();
        expect(webPlayer().timelineSegments()).toBeNull();
    });

    // DEFAUT-REVOIR-DEUX-FLUX-UNE-PLACE-F1 (26 Dec 2026): the form of the
    // address was asked for while the channel played on the account's only
    // place. It plays now, and the next one only when no picture comes.
    describe('the forms of a replay’s address', () => {
        const FORMS = ['a', 'b', 'c'].map((n) => `https://example.com/${n}.ts`);
        const seen = jest.fn();

        beforeEach(() => seen.mockClear());
        afterEach(() => jest.useRealTimers());

        async function replay(): Promise<void> {
            epgItems.set([epgItem('Archived Show', 0, 1)]);
            const { startCatchup } = TestBed.inject(XtreamUrlService);
            (startCatchup as jest.Mock).mockResolvedValueOnce(
                replayForms(FORMS, seen)
            );
            component.playLive(sampleChannel, true);
            fixture.detectChanges();
            await component.onProgramActivated({
                type: 'timeshift',
                program: { ...component.controlledEpgPrograms()[0] },
            });
            fixture.detectChanges();
        }
        const fail = (code: 'network-error' | 'unsupported-codec') => {
            webPlayer().playbackFailed.emit(code);
            fixture.detectChanges();
        };
        const picture = () => {
            const playback = component.activePlayback();
            if (!playback) throw new Error('Nothing is playing.');
            webPlayer().playbackStarted.emit(playback);
        };

        it('plays the next in the place of one without a picture, and keeps the one seen', async () => {
            await replay();
            expect(component.activeStreamUrl()).toBe(FORMS[0]);

            fail('network-error');
            expect(component.activeStreamUrl()).toBe(FORMS[1]);
            expect(component.activeCatchupProgram()?.title).toBe(
                'Archived Show'
            );
            expect(seen).not.toHaveBeenCalled();

            picture();
            expect(seen.mock.calls).toEqual([[FORMS[1]]]);
            // Cut once it played: its address is not at fault.
            fail('network-error');
            expect(component.activeStreamUrl()).toBe(FORMS[1]);
        });

        it('stops at the last one, and at a codec every form would send', async () => {
            await replay();
            for (let turn = 0; turn < 5; turn++) fail('network-error');
            expect(component.activeStreamUrl()).toBe(FORMS[2]);

            await replay();
            fail('unsupported-codec');
            fail('network-error');
            expect(component.activeStreamUrl()).toBe(FORMS[0]);
            expect(seen).not.toHaveBeenCalled();
        });

        it('leaves a form that stays silent, but never while Aurora is paused, nor for a channel clicked since', async () => {
            jest.useFakeTimers();
            await replay();
            webPlayer().pausedByAurora.mockReturnValue(true);
            jest.advanceTimersByTime(REPLAY_SILENT_MS);
            expect(component.activeStreamUrl()).toBe(FORMS[0]);

            webPlayer().pausedByAurora.mockReturnValue(false);
            jest.advanceTimersByTime(REPLAY_SILENT_MS);
            expect(component.activeStreamUrl()).toBe(FORMS[1]);

            // Slow, but its programme comes: this form is the right one.
            fixture.detectChanges();
            const video = document.createElement('video');
            const reads = jest
                .spyOn(video, 'readyState', 'get')
                .mockReturnValue(HTMLMediaElement.HAVE_METADATA);
            jest.spyOn(video, 'paused', 'get').mockReturnValue(false);
            fixture.debugElement
                .query(By.directive(StubWebPlayerViewComponent))
                .nativeElement.append(video);
            jest.advanceTimersByTime(3 * REPLAY_SILENT_MS);
            expect(component.activeStreamUrl()).toBe(FORMS[1]);
            reads.mockReturnValue(HTMLMediaElement.HAVE_NOTHING);

            component.playLive(sampleChannel, true);
            fixture.detectChanges();
            const channel = component.activeStreamUrl();
            jest.advanceTimersByTime(3 * REPLAY_SILENT_MS);
            expect(component.activeStreamUrl()).toBe(channel);
            expect(FORMS).not.toContain(channel);
        });
    });
});
