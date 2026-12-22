import { ClipboardModule } from '@angular/cdk/clipboard';
import { signal } from '@angular/core';
import {
    ComponentFixture,
    DeferBlockBehavior,
    TestBed,
} from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { By } from '@angular/platform-browser';
import { StorageMap } from '@ngx-pwa/local-storage';
import { TranslateModule } from '@ngx-translate/core';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    type PortalExternalPlayback,
} from '@iptvnator/portal/shared/util';
import {
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    type ExternalPlayerSession,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { VodSourceRowComponent } from '@iptvnator/ui/components';
import { of } from 'rxjs';
import { PlaybackDiagnosticPanelComponent } from '../playback-diagnostic-panel/playback-diagnostic-panel.component';
import { ElectronStreamHeadersService } from './electron-stream-headers.service';
import type { WebPlayerViewComponent as WebPlayerViewComponentInstance } from './web-player-view.component';
import {
    StubFullscreenChannelPanelComponent,
    StubHtmlVideoPlayerComponent,
} from './web-player-view.spec-stubs';

describe('WebPlayerViewComponent recovery panel with managed external players available (HTML5 only)', () => {
    let WebPlayerViewComponent: typeof import('./web-player-view.component').WebPlayerViewComponent;
    let fixture: ComponentFixture<WebPlayerViewComponentInstance>;
    let component: WebPlayerViewComponentInstance;
    let activeSession: ReturnType<typeof signal<ExternalPlayerSession | null>>;
    let closeSession: jest.Mock<
        Promise<void>,
        Parameters<PortalExternalPlayback['closeSession']>
    >;

    beforeAll(async () => {
        ({ WebPlayerViewComponent } =
            await import('./web-player-view.component'));
    });

    beforeEach(async () => {
        activeSession = signal<ExternalPlayerSession | null>(null);
        closeSession = jest.fn<
            Promise<void>,
            Parameters<PortalExternalPlayback['closeSession']>
        >(async () => undefined);
        await TestBed.configureTestingModule({
            deferBlockBehavior: DeferBlockBehavior.Playthrough,
            imports: [WebPlayerViewComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: StorageMap,
                    useValue: {
                        get: jest.fn(() =>
                            of({ player: VideoPlayer.Html5Player })
                        ),
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsManagedExternalPlayers: true },
                },
                {
                    provide: ElectronStreamHeadersService,
                    useValue: {
                        apply: jest.fn(() => null),
                        clear: jest.fn(),
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        showCaptions: () => false,
                        webPlayerSharedControls: () => false,
                    },
                },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: {
                        activeSession,
                        visibleSession: activeSession,
                        dismissActiveSession: jest.fn(),
                        closeSession,
                    },
                },
            ],
        })
            .overrideComponent(WebPlayerViewComponent, {
                set: {
                    imports: [
                        ClipboardModule,
                        MatButtonModule,
                        MatIconModule,
                        MatTooltipModule,
                        PlaybackDiagnosticPanelComponent,
                        StubFullscreenChannelPanelComponent,
                        StubHtmlVideoPlayerComponent,
                        TranslateModule,
                        VodSourceRowComponent,
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(WebPlayerViewComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput(
            'streamUrl',
            'https://example.com/live.m3u8'
        );
        fixture.componentRef.setInput('title', 'Recovery stream');
        fixture.componentRef.setInput('playbackSessionKey', 'content-a');
    });

    afterEach(() => fixture.destroy());

    // 3R-LECTEURS-HTML5-SEUL-F5 (Hugo, 3 Dec 2026 at 14:03: « On garde que
    // HTML5 […] Pas besoin d'un lecteur tiers »): with the managed external
    // players available, a decode failure offers no MPV or VLC card; with no
    // other source, only « Réessayer », which relaunches the HTML5 player.
    it('offers « Réessayer » and no MPV or VLC card for a decode failure, even with managed external players', async () => {
        await showDiagnostic();
        const banner = requiredElement('playback-diagnostic-banner');

        expect(
            banner.querySelectorAll('[data-test-id="playback-fallback-mpv"]')
                .length
        ).toBe(0);
        expect(
            banner.querySelectorAll('[data-test-id="playback-fallback-vlc"]')
                .length
        ).toBe(0);
        expect(
            banner.querySelectorAll('[data-test-id="playback-retry"]').length
        ).toBe(1);
        expect(
            Array.from(
                banner.querySelectorAll<HTMLElement>(
                    '.web-player-diagnostic__player-card'
                )
            ).map((card) => card.dataset['testId'])
        ).toEqual(['playback-retry']);
        expect(
            banner.querySelector(
                '[data-test-id="playback-alternative-sources"]'
            )
        ).toBeNull();

        expect(component.reloadToken()).toBe(0);
        const stalePlayer = player();
        click('playback-retry');
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(player()).not.toBe(stalePlayer);

        expect(component.reloadToken()).toBe(1);
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="playback-diagnostic-banner"]'
            )
        ).toBeNull();
    });

    it('reloads once for a same-tick double click on « Réessayer »', async () => {
        await showDiagnostic();
        const button = requiredButton('playback-retry');
        expect(component.reloadToken()).toBe(0);

        button.click();
        button.click();
        fixture.detectChanges();
        await fixture.whenStable();

        expect(component.reloadToken()).toBe(1);
    });

    async function showDiagnostic(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        player().playbackIssue.emit(mediaIssue());
        fixture.detectChanges();
    }

    function player(): StubHtmlVideoPlayerComponent {
        return fixture.debugElement.query(
            By.directive(StubHtmlVideoPlayerComponent)
        ).componentInstance as StubHtmlVideoPlayerComponent;
    }

    function click(testId: string): void {
        requiredButton(testId).click();
    }

    function requiredElement(testId: string): HTMLElement {
        const element = fixture.nativeElement.querySelector(
            `[data-test-id="${testId}"]`
        );
        expect(element).toBeInstanceOf(HTMLElement);
        if (!(element instanceof HTMLElement)) {
            throw new Error(`Expected ${testId} element`);
        }
        return element;
    }

    function requiredButton(testId: string): HTMLButtonElement {
        const button = requiredElement(testId);
        expect(button).toBeInstanceOf(HTMLButtonElement);
        if (!(button instanceof HTMLButtonElement)) {
            throw new Error(`Expected ${testId} button`);
        }
        return button;
    }
});

function mediaIssue(): PlaybackDiagnostic {
    return {
        code: PlaybackDiagnosticCode.MediaDecodeError,
        source: PlaybackDiagnosticSource.Hls,
        sourceUrl: 'https://example.com/live.m3u8',
        container: 'm3u8',
        mimeType: 'application/x-mpegURL',
        player: 'html5',
        audioCodecs: [],
        videoCodecs: [],
    };
}
