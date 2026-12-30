import { CdkCopyToClipboard } from '@angular/cdk/clipboard';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import {
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    PlaybackRecommendationReason,
    type PlaybackDiagnostic,
    type PlaybackRecommendation,
} from '@iptvnator/playback/util';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import {
    DownloadsService,
    NetworkStatusService,
    StreamProbeService,
    type DownloadItem,
    type StreamProbeAnswer,
} from '@iptvnator/services';
import { PcLibraryService } from '@iptvnator/services/pc-library';
import { PlaybackDiagnosticPanelComponent } from './playback-diagnostic-panel.component';

/**
 * 4-27 (idea 57, Hugo, 9 Dec 2026 at 20:50: « 57. »): offline, the player
 * blamed the stream or its provider (the old Aurora's D692, Hugo, 10 Oct
 * 2026: « il me dit reconnexion puis apres ile me dit le serveur refuse ce
 * flux […] alors que nan juste pas de connexion »). The panel now names the
 * missing connection first and, on the PC, offers what was downloaded.
 */
const PLAYBACK: ResolvedPortalPlayback = {
    streamUrl: 'http://provider.example/movie/user/pass/7.mkv',
    title: 'Brothers',
};

const FAILED: PlaybackDiagnostic = {
    code: PlaybackDiagnosticCode.NetworkError,
    source: PlaybackDiagnosticSource.Source,
    sourceUrl: PLAYBACK.streamUrl,
    container: 'matroska',
    mimeType: 'video/matroska',
    player: 'html5',
    audioCodecs: [],
    videoCodecs: [],
};

const RETRY: PlaybackRecommendation = {
    action: 'retry',
    reason: PlaybackRecommendationReason.RetryTransientFailure,
    priority: 'primary',
};

function item(
    status: DownloadItem['status'],
    fileAvailability?: DownloadItem['fileAvailability']
): DownloadItem {
    return { status, fileAvailability } as DownloadItem;
}

interface FakeProbes {
    readonly isAvailable: false;
    onDemandAvailable: boolean;
    heard: StreamProbeAnswer | null;
    lastAnswer(url: string | undefined): StreamProbeAnswer | null;
    isUnreachable(url: string | undefined): boolean;
}

describe('PlaybackDiagnosticPanelComponent offline (4-27)', () => {
    let fixture: ComponentFixture<PlaybackDiagnosticPanelComponent>;
    let probes: FakeProbes;
    let downloads: {
        isAvailable: ReturnType<typeof signal<boolean>>;
        downloads: ReturnType<typeof signal<DownloadItem[]>>;
        loadDownloads: jest.Mock;
        playDownload: jest.Mock;
    };
    let navigateByUrl: jest.Mock;

    const text = (selector: string) =>
        (fixture.nativeElement as HTMLElement).querySelector(selector)
            ?.textContent ?? '';
    const offerCard = () =>
        (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
            '[data-test-id="playback-offline-downloads"]'
        );
    const report = () =>
        JSON.parse(
            fixture.debugElement
                .query(By.css('[data-test-id="playback-copy-diagnostic"]'))
                .injector.get(CdkCopyToClipboard).text
        );
    // As a browser does: `navigator.onLine` turns, then the window says so
    // (NetworkStatusService reads the device at each event).
    let onLine: jest.SpyInstance<boolean, []>;
    const goOffline = () => {
        onLine.mockReturnValue(false);
        window.dispatchEvent(new Event('offline'));
        fixture.detectChanges();
    };
    const goOnline = () => {
        onLine.mockReturnValue(true);
        window.dispatchEvent(new Event('online'));
        fixture.detectChanges();
    };

    beforeEach(async () => {
        onLine = jest
            .spyOn(window.navigator, 'onLine', 'get')
            .mockReturnValue(true);
        probes = {
            isAvailable: false,
            onDemandAvailable: true,
            heard: null,
            lastAnswer(url) {
                return url === PLAYBACK.streamUrl ? this.heard : null;
            },
            isUnreachable(url) {
                return (
                    url === PLAYBACK.streamUrl &&
                    this.heard?.unreachable === true
                );
            },
        };
        downloads = {
            isAvailable: signal(true),
            downloads: signal<DownloadItem[]>([]),
            loadDownloads: jest.fn(() => Promise.resolve()),
            playDownload: jest.fn(() => Promise.resolve({ success: true })),
        };
        navigateByUrl = jest.fn(() => Promise.resolve(true));
        await TestBed.configureTestingModule({
            imports: [
                PlaybackDiagnosticPanelComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: StreamProbeService, useValue: probes },
                { provide: DownloadsService, useValue: downloads },
                { provide: Router, useValue: { navigateByUrl } },
            ],
        }).compileComponents();

        createPanel();
    });

    function createPanel(): void {
        fixture = TestBed.createComponent(PlaybackDiagnosticPanelComponent);
        fixture.componentRef.setInput('diagnostic', FAILED);
        fixture.componentRef.setInput('recommendations', [RETRY]);
        fixture.componentRef.setInput('playback', PLAYBACK);
        fixture.componentRef.setInput('isDesktop', true);
        fixture.componentRef.setInput('playbackExternallyTransferable', false);
    }

    it('offers Windows for a downloaded file it cannot read, never its address (idea 130)', () => {
        const shown = (id: string) =>
            (
                fixture.nativeElement as HTMLElement
            ).querySelector<HTMLButtonElement>(`[data-test-id="${id}"]`);
        fixture.detectChanges();
        expect(shown('playback-open-outside')).toBeNull();
        expect(shown('playback-copy-url')).not.toBeNull();

        fixture.componentRef.setInput('playback', {
            ...PLAYBACK,
            localFile: 'C:/Films/7.mkv',
        });
        fixture.detectChanges();
        expect(shown('playback-copy-url')).toBeNull();
        shown('playback-open-outside')?.click();
        expect(downloads.playDownload).toHaveBeenCalledWith('C:/Films/7.mkv');

        // « Mes fichiers »: the page knows its number alone.
        const openOutside = jest
            .spyOn(TestBed.inject(PcLibraryService), 'openOutside')
            .mockResolvedValue(true);
        fixture.componentRef.setInput('playback', {
            ...PLAYBACK,
            localFile: 'pc-file:dune',
        });
        fixture.detectChanges();
        expect(shown('playback-copy-url')).toBeNull();
        shown('playback-open-outside')?.click();
        expect(openOutside).toHaveBeenCalledWith('dune');
        expect(downloads.playDownload).toHaveBeenCalledTimes(1);

        // A film the phone keeps (6.3): no other player reaches it.
        const app = globalThis as { AuroraPhone?: unknown };
        app.AuroraPhone = { tell: jest.fn(), downloads: {} };
        try {
            fixture.componentRef.setInput('playback', {
                ...PLAYBACK,
                localFile: '7/Brothers.mkv',
            });
            fixture.detectChanges();
            expect(shown('playback-open-outside')).toBeNull();
            expect(shown('playback-copy-url')).toBeNull();
        } finally {
            delete app.AuroraPhone;
        }
        fixture.componentRef.setInput('playback', {
            ...PLAYBACK,
            localFile: 'C:/Films/7.mkv',
        });

        // Idea 131: half of it is there, Windows would read it no better.
        downloads.downloads.set([
            {
                ...item('downloading'),
                filePath: 'C:/Films/7.mkv',
                totalBytes: 100,
            },
        ]);
        fixture.detectChanges();
        expect(shown('playback-open-outside')).toBeNull();
        expect(shown('playback-copy-url')).toBeNull();

        // Idea 137: a film of its PC, on the phone: nothing here opens it.
        downloads.downloads.set([]);
        downloads.isAvailable.set(false);
        fixture.componentRef.setInput('playback', {
            ...PLAYBACK,
            localFile: 'pc:17',
        });
        fixture.detectChanges();
        expect(shown('playback-open-outside')).toBeNull();
        expect(shown('playback-copy-url')).toBeNull();
        // Its PC stopped sending it: the provider has no part in it.
        const said = () =>
            ['badge', 'headline', 'description', 'player-hint'].map((name) =>
                text(`.web-player-diagnostic__${name}`).trim()
            );
        const pcSaid = [
            'PLAYBACK_DIAGNOSTICS.PC_SILENT.TITLE',
            'PLAYBACK_DIAGNOSTICS.PC_SILENT.HEADLINE',
            'PLAYBACK_DIAGNOSTICS.PC_SILENT.DESCRIPTION',
            'PLAYBACK_DIAGNOSTICS.PC_SILENT.RETRY_HINT',
        ];
        expect(said()).toEqual(pcSaid);
        // Not for a file the phone had and could not read.
        fixture.componentRef.setInput('diagnostic', {
            ...FAILED,
            code: PlaybackDiagnosticCode.MediaDecodeError,
        });
        fixture.detectChanges();
        expect(said().some((words) => pcSaid.includes(words))).toBe(false);
    });

    afterEach(() => {
        // The window outlives each test: give it its network back.
        onLine.mockRestore();
        window.dispatchEvent(new Event('online'));
    });

    it('online, nothing changes: no offline title, no card, nothing in the copy', () => {
        fixture.detectChanges();

        expect(fixture.componentInstance.offline()).toBe(false);
        expect(text('.web-player-diagnostic__badge')).not.toContain('OFFLINE');
        expect(offerCard()).toBeNull();
        expect(report()).not.toHaveProperty('deviceOffline');
    });

    it('offline: « Pas de connexion Internet » as title, headline, description and retry hint — before the provider', () => {
        fixture.detectChanges();
        probes.heard = { httpStatus: 0, unreachable: true, at: Date.now() };
        goOffline();

        const panel = fixture.componentInstance;
        expect(panel.offline()).toBe(true);
        expect(text('.web-player-diagnostic__badge')).toContain(
            'PLAYBACK_DIAGNOSTICS.OFFLINE.TITLE'
        );
        expect(text('.web-player-diagnostic__headline')).toContain(
            'PLAYBACK_DIAGNOSTICS.OFFLINE.HEADLINE'
        );
        expect(text('.web-player-diagnostic__description')).toContain(
            'PLAYBACK_DIAGNOSTICS.OFFLINE.DESCRIPTION'
        );
        expect(panel.reasonKeyFor(RETRY)).toBe(
            'PLAYBACK_DIAGNOSTICS.OFFLINE.RETRY_HINT'
        );
        expect(report()).toMatchObject({ deviceOffline: true });
    });

    // APK-MOBILE.md, 4.37: what Android alone knows.
    it('in the phone app: a Wi-Fi to sign in to first, then a provider silent though the Internet works', () => {
        const says = (state: string) => {
            Object.assign(window, {
                AuroraPhone: { tell: jest.fn(), network: { state } },
            });
            window.dispatchEvent(
                new CustomEvent('aurora:app', { detail: { order: 'network' } })
            );
            fixture.detectChanges();
        };
        const description = () => text('.web-player-diagnostic__description');
        probes.heard = { httpStatus: 0, unreachable: true, at: Date.now() };
        try {
            says('unproven');
            expect(description().trim()).toBe(
                'PLAYBACK_DIAGNOSTICS.PROVIDER_UNREACHABLE.DESCRIPTION'
            );
            says('signIn');
            expect(text('.web-player-diagnostic__headline').trim()).toBe(
                'PLAYBACK_DIAGNOSTICS.OFFLINE.HEADLINE_SIGN_IN'
            );
            says('internet');
            expect(description().trim()).toBe(
                'PLAYBACK_DIAGNOSTICS.PROVIDER_UNREACHABLE.DESCRIPTION_ONLY'
            );
        } finally {
            Reflect.deleteProperty(window, 'AuroraPhone');
        }
    });

    it('a server that answered since the device went offline proves the connection: not offline', () => {
        fixture.detectChanges();
        goOffline();
        probes.heard = { httpStatus: 200, at: Date.now() + 1 };
        // A fresh input makes the panel read the probe again.
        fixture.componentRef.setInput('playback', { ...PLAYBACK });
        fixture.detectChanges();

        expect(fixture.componentInstance.offline()).toBe(false);
    });

    it('an answer heard before the device went offline proves nothing', () => {
        probes.heard = { httpStatus: 200, at: Date.now() - 60_000 };
        fixture.detectChanges();
        goOffline();

        expect(fixture.componentInstance.offline()).toBe(true);
    });

    it('a downloaded file (no http) is never told « no connection »', () => {
        fixture.componentRef.setInput('playback', {
            ...PLAYBACK,
            streamUrl: 'C:/Users/me/Videos/Brothers.mkv',
        });
        fixture.detectChanges();
        goOffline();

        expect(fixture.componentInstance.offline()).toBe(false);
    });

    it('a decode error had the bytes: never told « no connection »', () => {
        fixture.componentRef.setInput('diagnostic', {
            ...FAILED,
            code: PlaybackDiagnosticCode.MediaDecodeError,
        });
        fixture.detectChanges();
        goOffline();

        expect(fixture.componentInstance.offline()).toBe(false);
    });

    it('the network back: the panel says the cause it said before', () => {
        fixture.detectChanges();
        goOffline();
        expect(fixture.componentInstance.offline()).toBe(true);

        goOnline();
        expect(fixture.componentInstance.offline()).toBe(false);
    });

    // 4-27-RESEAU-UN-SEUL-SERVICE-F1: Chromium does not always send
    // « online » (detail-failure-watch.ts).
    it('a failure reads the device again: an « online » never sent does not keep « no connection » up', () => {
        fixture.detectChanges();
        goOffline();
        expect(fixture.componentInstance.offline()).toBe(true);

        // The network is back; the window says nothing. A new failure comes.
        onLine.mockReturnValue(true);
        fixture.componentRef.setInput('diagnostic', { ...FAILED });
        fixture.detectChanges();

        expect(fixture.componentInstance.offline()).toBe(false);
        expect(TestBed.inject(NetworkStatusService).online()).toBe(true);
    });

    it('the device went offline before the panel came: its time is the one the app saw, not the panel’s', () => {
        // The app follows the network from its start (the shell injects the
        // service): it sees the network go, 30 s ago.
        const wentAt = Date.now() - 30_000;
        const clock = jest.spyOn(Date, 'now').mockReturnValue(wentAt);
        goOffline();
        clock.mockRestore();
        // A server answered after the network went, then a failure brings a
        // panel: the connection works — not « no connection ».
        probes.heard = { httpStatus: 200, at: wentAt + 10_000 };
        fixture.destroy();
        createPanel();
        fixture.detectChanges();

        expect(TestBed.inject(NetworkStatusService).offlineSince()).toBe(
            wentAt
        );
        expect(fixture.componentInstance.offline()).toBe(false);
    });

    it('offline on the PC with a download on its disk: the card « Mes téléchargements » opens the Downloads page', () => {
        downloads.downloads.set([
            item('completed', 'missing'),
            item('downloading'),
            item('completed'),
        ]);
        fixture.detectChanges();
        goOffline();

        expect(text('.web-player-diagnostic__description')).toContain(
            'PLAYBACK_DIAGNOSTICS.OFFLINE.DESCRIPTION_DOWNLOADS'
        );
        const card = offerCard();
        expect(card?.textContent).toContain(
            'PLAYBACK_DIAGNOSTICS.OFFLINE.DOWNLOADS'
        );
        card?.click();
        expect(navigateByUrl).toHaveBeenCalledWith('/workspace/downloads');
    });

    it('offline, the list is asked again (a file gone is never offered)', () => {
        fixture.detectChanges();
        expect(downloads.loadDownloads).not.toHaveBeenCalled();
        goOffline();
        expect(downloads.loadDownloads).toHaveBeenCalledTimes(1);
    });

    it('no card when every download is gone from the disk or unfinished', () => {
        downloads.downloads.set([
            item('completed', 'missing'),
            item('failed'),
            item('queued'),
        ]);
        fixture.detectChanges();
        goOffline();

        expect(offerCard()).toBeNull();
        expect(text('.web-player-diagnostic__description')).not.toContain(
            'DESCRIPTION_DOWNLOADS'
        );
    });

    it('no card where downloads do not exist (the phone, a browser), and the list is never asked', () => {
        downloads.isAvailable.set(false);
        downloads.downloads.set([item('completed')]);
        fixture.detectChanges();
        goOffline();

        expect(fixture.componentInstance.offline()).toBe(true);
        expect(offerCard()).toBeNull();
        expect(downloads.loadDownloads).not.toHaveBeenCalled();
    });

    it('offline, no codec hint: it would blame the file', () => {
        fixture.componentRef.setInput('diagnostic', {
            ...FAILED,
            code: PlaybackDiagnosticCode.UnsupportedContainer,
            videoCodecs: ['hevc'],
        });
        fixture.detectChanges();
        goOffline();

        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                '[data-test-id="playback-codec-hint"]'
            )
        ).toBeNull();
    });
});
