import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DownloadSpeedTestService } from '@iptvnator/services';
import type { ElectronDownloadSpeedTestResult } from '@iptvnator/shared/interfaces';
import { DownloadSpeedTestComponent } from './download-speed-test.component';
import {
    DownloadThroughputPanelComponent,
    SLOW_AFTER_POINTS,
    type ThroughputPanelData,
} from './download-throughput-panel.component';

// The old Aurora's panel (`notes/ecrans-ancien/telechargements.md`): « 8,4 Mo/s »,
// « 70 Mb/s · 1 transfert en cours », « Record : » and « Session : » on the
// right; at rest one line, « Aucun transfert », with « Record : — » and
// « Session : 0 o ».

const MB = 1024 ** 2;

const FRENCH = {
    DOWNLOADS: {
        THROUGHPUT: {
            TITLE: 'Débit',
            UNIT: { B: 'o', KB: 'Ko', MB: 'Mo', GB: 'Go', TB: 'To' },
            PER_SECOND: '/s',
            MEGABITS: '{{value}} Mb/s',
            RUNNING_ONE: '1 transfert en cours',
            RUNNING_MANY: '{{count}} transferts en cours',
            QUEUED_ONLY: '0 transfert en cours',
            NONE: 'aucun transfert',
            SLOW: 'Débit actuel bien en dessous de votre record ({{percent}} %)',
            CHART_LABEL: 'Débit des trois dernières minutes',
            IDLE: 'Aucun transfert',
            RECORD: 'Record :',
            SESSION: 'Session :',
            TEST: {
                RUN: 'Tester le débit',
                RUN_SERVER: 'Tester le débit du serveur',
                RUNNING: 'Test en cours…',
            },
        },
    },
};

const RUNNING: ThroughputPanelData = {
    rate: 8.4 * MB,
    busy: true,
    activeCount: 1,
    history: [1, 2, 3],
    capacity: 180,
    sessionBytes: 1.2 * 1024 ** 3,
    record: 35.2 * MB,
};

const AT_REST: ThroughputPanelData = {
    ...RUNNING,
    busy: false,
    activeCount: 0,
    rate: 0,
    history: [],
    sessionBytes: 0,
    record: 0,
};

/** The page's panel, with its « Tester le débit » projected inside. */
@Component({
    imports: [DownloadThroughputPanelComponent, DownloadSpeedTestComponent],
    template: `
        <app-download-throughput-panel [snapshot]="snapshot()">
            <app-download-speed-test playlistId="playlist-1" />
        </app-download-throughput-panel>
    `,
})
class PanelWithTestComponent {
    readonly snapshot = signal<ThroughputPanelData>(AT_REST);
}

describe('DownloadThroughputPanelComponent', () => {
    let fixture: ComponentFixture<DownloadThroughputPanelComponent>;
    let finishTest: (result: ElectronDownloadSpeedTestResult) => void;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                DownloadThroughputPanelComponent,
                PanelWithTestComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: DownloadSpeedTestService,
                    useValue: {
                        run: () =>
                            new Promise<ElectronDownloadSpeedTestResult>(
                                (resolve) => {
                                    finishTest = resolve;
                                }
                            ),
                    },
                },
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FRENCH);
        translate.use('fr');
        fixture = TestBed.createComponent(DownloadThroughputPanelComponent);
    });

    function render(snapshot: ThroughputPanelData): HTMLElement {
        fixture.componentRef.setInput('snapshot', snapshot);
        fixture.detectChanges();
        return fixture.nativeElement;
    }

    function text(host: HTMLElement, testId: string): string | null {
        return (
            host
                .querySelector(`[data-test-id="${testId}"]`)
                ?.textContent?.replace(/\s+/g, ' ')
                .trim() ?? null
        );
    }

    it('writes the live rate like the validated mock-up', () => {
        const host = render(RUNNING);

        expect(text(host, 'downloads-throughput-rate')).toBe('8,4Mo/s');
        expect(text(host, 'downloads-throughput-detail')).toBe(
            '70 Mb/s · 1 transfert en cours'
        );
        expect(text(host, 'downloads-throughput-record')).toBe(
            'Record : 35,2 Mo/s'
        );
        expect(text(host, 'downloads-throughput-session')).toBe(
            'Session : 1,2 Go'
        );
        expect(text(host, 'downloads-throughput-idle')).toBeNull();
        expect(
            host
                .querySelector('[data-test-id="downloads-throughput"]')
                ?.classList.contains('throughput--live')
        ).toBe(true);
    });

    it('draws the curve of the snapshot, named for screen readers', () => {
        const host = render(RUNNING);
        const svg = host.querySelector('[data-test-id="throughput-sparkline"]');

        expect(svg?.getAttribute('aria-label')).toBe(
            'Débit des trois dernières minutes'
        );
        expect(
            host.querySelector('[data-test-id="throughput-sparkline-line"]')
        ).not.toBeNull();
    });

    it('counts several transfers, or says that one waits', () => {
        let host = render({ ...RUNNING, activeCount: 3 });
        expect(text(host, 'downloads-throughput-detail')).toBe(
            '70 Mb/s · 3 transferts en cours'
        );

        // The old Aurora: « — » for the rate, « aucun transfert ·
        // 0 transfert en cours » while the queue only waits.
        host = render({ ...RUNNING, activeCount: 0, rate: 0 });
        expect(text(host, 'downloads-throughput-rate')).toBe('—');
        expect(text(host, 'downloads-throughput-detail')).toBe(
            'aucun transfert · 0 transfert en cours'
        );
    });

    it('folds to one line at rest, without a curve', () => {
        const host = render({
            ...RUNNING,
            busy: false,
            activeCount: 0,
            rate: 0,
            history: [],
        });

        expect(text(host, 'downloads-throughput-idle')).toBe('Aucun transfert');
        expect(text(host, 'downloads-throughput-rate')).toBeNull();
        expect(host.querySelector('app-throughput-sparkline')).toBeNull();
        expect(
            host
                .querySelector('[data-test-id="downloads-throughput"]')
                ?.classList.contains('throughput--idle')
        ).toBe(true);
        expect(text(host, 'downloads-throughput-record')).toBe(
            'Record : 35,2 Mo/s'
        );
    });

    it('tells « Record : — » and « Session : 0 o » before any download', () => {
        const host = render(AT_REST);

        expect(text(host, 'downloads-throughput-record')).toBe('Record : —');
        expect(text(host, 'downloads-throughput-session')).toBe(
            'Session : 0 o'
        );
    });

    it('opens the full panel while a speed test runs, then keeps its result', async () => {
        // whenStable() renders every fixture, the bare one of beforeEach too.
        render(AT_REST);
        const page = TestBed.createComponent(PanelWithTestComponent);
        page.detectChanges();
        const host: HTMLElement = page.nativeElement;
        const panel = () =>
            host.querySelector('[data-test-id="downloads-throughput"]');

        expect(panel()?.classList.contains('throughput--idle')).toBe(true);
        expect(text(host, 'downloads-speed-test-label')).toBe(
            'Tester le débit du serveur'
        );

        (
            host.querySelector(
                '[data-test-id="downloads-speed-test-run"]'
            ) as HTMLButtonElement
        ).click();
        page.detectChanges();
        expect(panel()?.classList.contains('throughput--live')).toBe(true);
        expect(text(host, 'downloads-throughput-rate')).toBe('—');

        finishTest({ ok: false, reason: 'failed' });
        await page.whenStable();
        page.detectChanges();
        expect(panel()?.classList.contains('throughput--live')).toBe(true);
    });

    it('tells a rate under half the record, once the transfer settled', () => {
        const settled = Array.from({ length: SLOW_AFTER_POINTS }, () => 1);
        const slow = { ...RUNNING, rate: 17 * MB, history: settled };

        // 17 Mo/s of a 35,2 Mo/s record: 48 %.
        expect(text(render(slow), 'downloads-throughput-slow')).toBe(
            'Débit actuel bien en dessous de votre record (48 %)'
        );
        expect(
            text(
                render({ ...slow, history: settled.slice(1) }),
                'downloads-throughput-slow'
            )
        ).toBeNull();
        expect(
            text(
                render({ ...slow, rate: 17.6 * MB }),
                'downloads-throughput-slow'
            )
        ).toBeNull();
        expect(
            text(
                render({ ...slow, activeCount: 0 }),
                'downloads-throughput-slow'
            )
        ).toBeNull();
        expect(
            text(render({ ...slow, record: 0 }), 'downloads-throughput-slow')
        ).toBeNull();
    });
});
