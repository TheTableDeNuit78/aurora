import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { LiveLayoutSidebarStateService } from '@iptvnator/portal/shared/util';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import {
    epgItem,
    HOUR,
    sampleChannel,
    StubWebPlayerViewComponent,
} from './live-stream-layout-stubs.spec-data';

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

    it('offers archive playback where provider catch-up can play', () => {
        expect(component.archivePlaybackAvailable()).toBe(true);
        expect(component.archiveDownloadsAvailable()).toBe(true);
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
});
