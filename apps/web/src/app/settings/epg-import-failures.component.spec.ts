import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    EpgImportProgress,
    EpgProgressService,
} from '@iptvnator/epg/data-access';
import { ELECTRON_BRIDGE_SECURITY_ERROR_CODES } from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components/confirm-dialog';
import type { ConfirmDialogData } from '@iptvnator/ui/components';
import { EpgImportFailuresComponent } from './epg-import-failures.component';

// Hugo, 19 Dec 2026 at 01:13: IPTVnator's « EPG IMPORT » panel no longer
// shows. What it alone said of a failed guide — the cause, the retry, the
// question that allows a source — is written in Réglages ▸ EPG.
describe('EpgImportFailuresComponent', () => {
    const failures = signal<EpgImportProgress[]>([]);
    const epgProgress = {
        failures,
        retry: jest.fn(),
        dismiss: jest.fn(),
        trustPrivateNetworkSourceAndRetry: jest.fn(),
        trustInsecureTlsHostAndRetry: jest.fn(),
    };
    const dialogs = { openConfirmDialog: jest.fn() };
    let fixture: ComponentFixture<EpgImportFailuresComponent>;

    const all = (id: string) =>
        Array.from(
            (fixture.nativeElement as HTMLElement).querySelectorAll(
                `[data-test-id="${id}"]`
            )
        ) as HTMLElement[];

    async function show(...items: EpgImportProgress[]): Promise<void> {
        failures.set(items);
        await fixture.whenStable();
    }

    beforeEach(async () => {
        jest.clearAllMocks();
        failures.set([]);
        await TestBed.configureTestingModule({
            imports: [EpgImportFailuresComponent, TranslateModule.forRoot()],
            providers: [
                { provide: EpgProgressService, useValue: epgProgress },
                { provide: DialogService, useValue: dialogs },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(EpgImportFailuresComponent);
        fixture.autoDetectChanges();
        await fixture.whenStable();
    });

    it('writes nothing while no guide failed, and goes with the last failure', async () => {
        expect(all('epg-import-failures')).toHaveLength(0);

        await show({ url: 'https://epg.example/guide.xml', status: 'error' });
        expect(all('epg-import-failure')).toHaveLength(1);

        await show();
        expect(all('epg-import-failures')).toHaveLength(0);
    });

    // Seen in the exe on 23 Nov 2026: « URL host could not be resolved », in
    // English, in an app that speaks French. The message as it came stays in
    // the bubble.
    it("writes each source's short address and its cause in the app's words", async () => {
        await show(
            {
                url: 'https://epg.example/a/guide.xml?token=secret',
                status: 'error',
                error: 'URL host could not be resolved',
            },
            {
                url: 'https://epg.example/other.xml',
                status: 'error',
                error: 'Response body is null',
            }
        );

        const causes = all('epg-import-failure-cause');
        expect(causes.map((cause) => cause.textContent?.trim())).toEqual([
            'EPG.IMPORT_ERROR_HOST',
            'EPG.ERROR',
        ]);
        expect(causes[0].getAttribute('title')).toBe(
            'URL host could not be resolved'
        );
        const row = all('epg-import-failure')[0];
        expect(row.textContent).toContain('epg.example/…/guide.xml');
        // Nor in the bubble: a provider's guide carries the password there
        // (DEFAUT-BULLE-MONTRE-MOT-DE-PASSE-F8).
        expect(row.outerHTML).not.toContain('secret');
        // Said to a screen reader as it comes, without a click.
        expect(row.closest('[role="status"]')).not.toBeNull();
    });

    it('retries or closes the source of its own row', async () => {
        await show(
            { url: 'https://epg.example/one.xml', status: 'error' },
            { url: 'https://epg.example/two.xml', status: 'error' }
        );

        all('epg-import-retry')[1].click();
        expect(epgProgress.retry.mock.calls).toEqual([
            ['https://epg.example/two.xml'],
        ]);
        all('epg-import-dismiss')[0].click();
        expect(epgProgress.dismiss.mock.calls).toEqual([
            ['https://epg.example/one.xml'],
        ]);
        // Nothing to allow in an ordinary failure.
        expect(all('epg-import-trust')).toHaveLength(0);
    });

    it.each([
        {
            errorCode:
                ELECTRON_BRIDGE_SECURITY_ERROR_CODES.EpgPrivateNetworkBlocked,
            label: 'EPG.ALLOW_PRIVATE_SOURCE',
            trusted: [['http://192.168.1.20/guide.xml']],
            insecure: [],
        },
        {
            errorCode:
                ELECTRON_BRIDGE_SECURITY_ERROR_CODES.InvalidTlsCertificate,
            label: 'EPG.TRUST_TLS_HOST',
            trusted: [],
            insecure: [['http://192.168.1.20/guide.xml', 'box.local']],
        },
    ])(
        'asks before it allows a source ($label)',
        async ({ errorCode, label, trusted, insecure }) => {
            await show({
                url: 'http://192.168.1.20/guide.xml',
                status: 'error',
                errorCode,
                errorHost: 'box.local',
            });

            const button = all('epg-import-trust')[0];
            expect(button.textContent?.trim()).toBe(label);
            button.click();

            const asked = dialogs.openConfirmDialog.mock
                .calls[0][0] as ConfirmDialogData;
            expect(asked).toMatchObject({
                title: `${label}_TITLE`,
                message: `${label}_WARNING`,
                confirmLabel: label,
            });
            // Nothing is allowed before the answer.
            expect(
                epgProgress.trustPrivateNetworkSourceAndRetry
            ).not.toHaveBeenCalled();
            expect(
                epgProgress.trustInsecureTlsHostAndRetry
            ).not.toHaveBeenCalled();

            asked.onConfirm();
            expect(
                epgProgress.trustPrivateNetworkSourceAndRetry.mock.calls
            ).toEqual(trusted);
            expect(epgProgress.trustInsecureTlsHostAndRetry.mock.calls).toEqual(
                insecure
            );
        }
    );
});
