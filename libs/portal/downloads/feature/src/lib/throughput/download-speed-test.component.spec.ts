import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DownloadSpeedTestService } from '@iptvnator/services';
import type { ElectronDownloadSpeedTestResult } from '@iptvnator/shared/interfaces';
import { DownloadSpeedTestComponent } from './download-speed-test.component';

const MB = 1024 ** 2;

const FRENCH = {
    DOWNLOADS: {
        THROUGHPUT: {
            UNIT: { B: 'o', KB: 'Ko', MB: 'Mo', GB: 'Go', TB: 'To' },
            PER_SECOND: '/s',
            MEGABITS: '{{value}} Mb/s',
            TEST: {
                RUN: 'Tester le débit',
                RUN_SERVER: 'Tester le débit du serveur',
                RUNNING: 'Test en cours…',
                CHART_LABEL: 'Débit pendant le test',
                DETAIL: '{{amount}} en {{seconds}} s · serveur : {{server}}',
                LIMITED: 'Bien en dessous de votre record',
                NOTHING: "Téléchargez d'abord un film de ce compte",
                FAILED: "Le test n'a pas abouti",
                VERDICT: {
                    EXCELLENT: 'excellent',
                    GOOD: 'bon',
                    FAIR: 'moyen',
                    POOR: 'faible',
                },
            },
        },
    },
};

describe('DownloadSpeedTestComponent', () => {
    let fixture: ComponentFixture<DownloadSpeedTestComponent>;
    let finish: (result: ElectronDownloadSpeedTestResult) => void;
    const speedTest = jest.fn(
        () =>
            new Promise<ElectronDownloadSpeedTestResult>((resolve) => {
                finish = resolve;
            })
    );

    const text = (id: string) =>
        (
            fixture.nativeElement.querySelector(
                `[data-test-id="${id}"]`
            ) as HTMLElement | null
        )?.textContent
            ?.replace(/\s+/g, ' ')
            .trim() ?? null;
    const button = () =>
        fixture.nativeElement.querySelector(
            '[data-test-id="downloads-speed-test-run"]'
        ) as HTMLButtonElement;

    beforeEach(async () => {
        speedTest.mockClear();
        await TestBed.configureTestingModule({
            imports: [DownloadSpeedTestComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: DownloadSpeedTestService,
                    useValue: { run: speedTest },
                },
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FRENCH);
        translate.use('fr');
        fixture = TestBed.createComponent(DownloadSpeedTestComponent);
        fixture.componentRef.setInput('playlistId', 'playlist-1');
        fixture.detectChanges();
    });

    async function finishWith(result: ElectronDownloadSpeedTestResult) {
        finish(result);
        await fixture.whenStable();
        fixture.detectChanges();
    }

    it('always offers the test, and runs one at a time', async () => {
        // The old Aurora's words: « Tester le débit du serveur » on the
        // panel at rest, « Test en cours… » while it reads.
        expect(text('downloads-speed-test-label')).toBe(
            'Tester le débit du serveur'
        );
        expect(button().disabled).toBe(false);

        button().click();
        fixture.detectChanges();
        expect(text('downloads-speed-test-label')).toBe('Test en cours…');
        expect(button().disabled).toBe(true);
        expect(
            button()
                .querySelector('mat-icon')
                ?.classList.contains('speed-test__spin')
        ).toBe(true);
        await fixture.componentInstance.run();
        expect(speedTest).toHaveBeenCalledTimes(1);
        expect(speedTest).toHaveBeenCalledWith('playlist-1');

        await finishWith({
            ok: true,
            bytes: 40 * MB,
            seconds: 4.8,
            samples: [1, 2, 3],
            server: 'nginx',
        });
        expect(button().disabled).toBe(false);
        // In the full panel the button says less.
        expect(text('downloads-speed-test-label')).toBe('Tester le débit');
    });

    it('says « Tester le débit » while a download runs, with its bolt', () => {
        fixture.componentRef.setInput('busy', true);
        fixture.detectChanges();

        expect(text('downloads-speed-test-label')).toBe('Tester le débit');
        // The registry's icon name (C99 A: no icon font, so no ligature text).
        expect(
            button()
                .querySelector('mat-icon')
                ?.getAttribute('data-mat-icon-name')
        ).toBe('bolt');
        expect(button().getAttribute('aria-hidden')).toBeNull();
    });

    it.each([
        // download-speed-verdict.ts: excellent from 40 Mb/s, good from 15,
        // fair from 5, poor under.
        [40 * MB, 'ok'],
        [3 * MB, 'ok'],
        [1 * MB, 'warn'],
        [0.5 * MB, 'danger'],
    ] as const)(
        'colours the verdict of %p bytes in a second as %s',
        async (bytes, tone) => {
            button().click();
            await finishWith({
                ok: true,
                bytes,
                seconds: 1,
                samples: [1, 2],
                server: 'x',
            });
            const verdict = fixture.nativeElement.querySelector(
                '.speed-test__verdict'
            ) as HTMLElement;
            expect(verdict.classList).toContain(`speed-test__verdict--${tone}`);
        }
    );

    it('draws the test curve plain, in the accent, without gradients', async () => {
        button().click();
        await finishWith({
            ok: true,
            bytes: 4 * MB,
            seconds: 1,
            samples: [1, 3, 2],
            server: 'x',
        });
        const svg = fixture.nativeElement.querySelector(
            '.speed-test__curve [data-test-id="throughput-sparkline"]'
        ) as SVGElement;
        expect(svg.classList).toContain('throughput-sparkline--plain');
        expect(
            svg
                .querySelector('[data-test-id="throughput-sparkline-line"]')
                ?.getAttribute('stroke')
        ).toBeNull();
        expect(
            fixture.nativeElement
                .querySelector('.speed-test__result')
                ?.classList.contains('speed-test__result--filled')
        ).toBe(true);
    });

    it('tells the rate, its verdict, the amount and the server', async () => {
        button().click();
        await finishWith({
            ok: true,
            bytes: 40 * MB,
            seconds: 4.8,
            samples: [1, 2, 3],
            server: 'nginx',
        });

        // 40 MiB in 4.8 s = 8.33 MiB/s = 69.9 Mb/s, shown whole from 10
        // (throughput-format.ts:105-118): « excellent » from 40 Mb/s.
        expect(text('downloads-speed-test-rate')).toBe(
            '8,3 Mo/s · 70 Mb/s — excellent'
        );
        expect(text('downloads-speed-test-detail')).toBe(
            '40 Mo en 4,8 s · serveur : nginx'
        );
        expect(text('downloads-speed-test-limited')).toBeNull();
    });

    it('notes a test far under the record of real downloads', async () => {
        fixture.componentRef.setInput('record', 10 * MB);
        button().click();
        // 4 MB in 1 s = 33.6 Mb/s « bon »: never « limited ».
        await finishWith({
            ok: true,
            bytes: 4 * MB,
            seconds: 1,
            samples: [1],
            server: 'x',
        });
        expect(text('downloads-speed-test-limited')).toBeNull();

        button().click();
        // 1 MB in 1 s = 8.4 Mb/s « moyen », under half of 10 MB/s.
        await finishWith({
            ok: true,
            bytes: 1 * MB,
            seconds: 1,
            samples: [1],
            server: 'x',
        });
        expect(text('downloads-speed-test-limited')).toBe(
            'Bien en dessous de votre record'
        );
    });

    it('says when there is nothing to test, or when the test failed', async () => {
        button().click();
        await finishWith({ ok: false, reason: 'nothing-to-test' });
        expect(text('downloads-speed-test-nothing')).toBe(
            "Téléchargez d'abord un film de ce compte"
        );

        button().click();
        await finishWith({ ok: false, reason: 'failed' });
        expect(text('downloads-speed-test-failed')).toBe(
            "Le test n'a pas abouti"
        );
        expect(text('downloads-speed-test-nothing')).toBeNull();
        expect(text('downloads-speed-test-rate')).toBeNull();
    });

    it('tests every source from the global page', async () => {
        fixture.componentRef.setInput('playlistId', '');
        button().click();
        expect(speedTest).toHaveBeenCalledWith(undefined);
        await finishWith({ ok: false, reason: 'nothing-to-test' });
    });
});
