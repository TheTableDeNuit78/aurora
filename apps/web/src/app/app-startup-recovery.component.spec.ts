import { TestBed } from '@angular/core/testing';
import { provideMockStore } from '@ngrx/store/testing';
import { TranslateModule } from '@ngx-translate/core';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { AppStartupRecoveryComponent } from './app-startup-recovery.component';
import { AppMaintenanceService } from './services/app-maintenance.service';

// « La version de l'app, je m'en fous, tu supprimes » (Hugo, 17 Nov 2026 at
// 03:51). IPTVnator printed « IPTVnator 0.25.0 · Stable » under the recovery
// buttons; Aurora prints no build line, even if a bridge offered the status.
// Its « Check for updates » left with its updater (C531 A): an old bridge that
// still offered one adds no button either.
describe('startup recovery', () => {
    afterEach(() => {
        delete (window as { electron?: unknown }).electron;
    });

    it('shows no app version, channel, upstream name or update check', async () => {
        // The status an IPTVnator bridge answered, as a plain object: its type
        // left the shared interfaces with the updater.
        const status = {
            currentVersion: '0.25.0',
            installedChannel: 'stable',
            channel: 'stable',
            status: 'idle',
            supportedSelfUpdate: true,
            manualDownloadUrl: 'https://example.invalid/releases',
        };
        const getAppUpdateStatus = jest.fn(() => Promise.resolve(status));
        const checkForAppUpdate = jest.fn();
        (window as { electron?: unknown }).electron = {
            getAppUpdateStatus,
            checkForAppUpdate,
        };
        await TestBed.configureTestingModule({
            imports: [AppStartupRecoveryComponent, TranslateModule.forRoot()],
            providers: [provideMockStore()],
        }).compileComponents();
        const fixture = TestBed.createComponent(AppStartupRecoveryComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        const element = fixture.nativeElement as HTMLElement;
        expect(
            element.querySelector('[data-test-id="startup-version"]')
        ).toBeNull();
        expect(element.textContent).not.toContain('0.25.0');
        expect(element.textContent).not.toMatch(/IPTVnator/i);
        expect(getAppUpdateStatus).not.toHaveBeenCalled();
        expect(
            element.querySelector('[data-test-id="startup-check-updates"]')
        ).toBeNull();
        expect(element.textContent).not.toContain('CHECK_UPDATES');
        expect(checkForAppUpdate).not.toHaveBeenCalled();
        // The recovery actions themselves stay.
        expect(
            element.querySelector('[data-test-id="startup-open-settings"]')
        ).not.toBeNull();
    });

    // Since Windows' own title bar (choice C50 A, 17 Nov 2026), the app menu
    // IPTVnator's « ≡ » opened lives under « ⋯ » in Aurora's bar, which this
    // screen does not have: it offers the menu itself (regression found on
    // 20 Nov 2026 at 08:33, startup-recovery.e2e.ts).
    async function render(runtime: {
        offersAppMenuUnderMore: boolean;
        openApplicationMenu: jest.Mock;
    }): Promise<HTMLElement> {
        await TestBed.configureTestingModule({
            imports: [AppStartupRecoveryComponent, TranslateModule.forRoot()],
            providers: [
                provideMockStore(),
                {
                    provide: AppMaintenanceService,
                    useValue: { openSettings: jest.fn() },
                },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(AppStartupRecoveryComponent);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    it('opens the application menu under Windows’ own title bar', async () => {
        const openApplicationMenu = jest.fn();
        const element = await render({
            offersAppMenuUnderMore: true,
            openApplicationMenu,
        });
        const actions = Array.from(
            element.querySelectorAll<HTMLButtonElement>(
                '.startup-recovery-actions button'
            )
        );
        const menu = element.querySelector<HTMLButtonElement>(
            '[data-test-id="startup-open-menu"]'
        );

        // C589 B: « Menu », its whole name for assistive technologies.
        expect(menu?.textContent?.trim()).toBe('STARTUP.MENU');
        expect(menu?.getAttribute('aria-label')).toBe('MENU.OPEN');
        expect(menu?.getAttribute('aria-haspopup')).toBe('menu');
        // After « Open settings », in the same row.
        expect(actions.map((b) => b.dataset['testId'])).toEqual([
            'startup-open-settings',
            'startup-open-menu',
        ]);
        menu?.click();
        expect(openApplicationMenu).toHaveBeenCalledTimes(1);
    });

    it('adds no menu button where the window keeps its own « ≡ » or none', async () => {
        const element = await render({
            offersAppMenuUnderMore: false,
            openApplicationMenu: jest.fn(),
        });

        expect(
            element.querySelector('[data-test-id="startup-open-menu"]')
        ).toBeNull();
    });
});
