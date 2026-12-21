import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import {
    NetworkStatusService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { WorkspaceShellOfflineBannerComponent } from './workspace-shell-offline-banner.component';

// 4-29 (idea 65; Hugo, 9 Dec 2026 at 20:50: « un bandeau « Hors ligne »
// quand internet tombe, qui dit que ce qui est gardé reste accessible »).
describe('WorkspaceShellOfflineBannerComponent', () => {
    const online = signal(true);
    let fixture: ComponentFixture<WorkspaceShellOfflineBannerComponent>;

    async function render(supportsDownloads: boolean): Promise<void> {
        online.set(true);
        await TestBed.configureTestingModule({
            imports: [
                WorkspaceShellOfflineBannerComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                provideRouter([]),
                { provide: NetworkStatusService, useValue: { online } },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsDownloads },
                },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(WorkspaceShellOfflineBannerComponent);
        fixture.detectChanges();
    }

    const banner = (): HTMLElement | null =>
        fixture.nativeElement.querySelector(
            '[data-test-id="network-offline-banner"]'
        );
    const downloadsLink = (): HTMLAnchorElement | null =>
        fixture.nativeElement.querySelector(
            '[data-test-id="network-offline-downloads"]'
        );

    it('renders nothing while the device has a network', async () => {
        await render(true);
        expect(banner()).toBeNull();
    });

    it('says what stays, opens the downloads, and leaves with the network back (PC)', async () => {
        await render(true);
        online.set(false);
        fixture.detectChanges();

        expect(banner()?.getAttribute('role')).toBe('status');
        expect(banner()?.textContent).toContain(
            'WORKSPACE.SHELL.OFFLINE_BANNER.WITH_DOWNLOADS'
        );
        expect(downloadsLink()?.getAttribute('href')).toBe(
            '/workspace/downloads'
        );

        online.set(true);
        fixture.detectChanges();
        expect(banner()).toBeNull();
    });

    it('names only what is loaded where the app has no downloads (phone, browser)', async () => {
        await render(false);
        online.set(false);
        fixture.detectChanges();

        expect(banner()?.textContent).toContain(
            'WORKSPACE.SHELL.OFFLINE_BANNER.TEXT'
        );
        expect(banner()?.textContent).not.toContain('WITH_DOWNLOADS');
        expect(downloadsLink()).toBeNull();
    });
});
