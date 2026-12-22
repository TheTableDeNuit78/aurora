import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { ServerStorageStatusService } from '@iptvnator/services';
import { WorkspaceShellRailComponent } from './workspace-shell-rail.component';

describe('WorkspaceShellRailComponent', () => {
    let fixture: ComponentFixture<WorkspaceShellRailComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [WorkspaceShellRailComponent],
            providers: [
                provideRouter([]),
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: of(null),
                        onTranslationChange: of(null),
                        onDefaultLangChange: of(null),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(WorkspaceShellRailComponent);
    });

    // barre.md § 1.1: the name, the screens, the search, "More", Settings.
    it('orders the bar as the old Aurora did', () => {
        fixture.detectChanges();

        const rail: HTMLElement =
            fixture.nativeElement.querySelector('.app-rail');
        expect(
            [...rail.children].map(
                (child) =>
                    (child as HTMLElement).dataset['testId'] ??
                    child.className.split(' ')[0]
            )
        ).toEqual([
            'bar-brand',
            'rail-scroller',
            'rail-more-zone',
            'bar-settings',
        ]);
    });

    it('has a single Settings entry, the wheel', () => {
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelectorAll(
                'a[href="/workspace/settings"]'
            )
        ).toHaveLength(1);
    });

    // 3B-BIENVENUE-MAQUETTE (18): with no account, a greyed tab has no link,
    // says it is disabled, and a click on it selects nothing.
    it('draws a greyed tab without a link, and a click on it selects nothing', () => {
        fixture.componentRef.setInput('tabs', [
            {
                key: 'movies',
                label: 'Films',
                icon: 'movie',
                path: [],
                disabled: true,
            },
            {
                key: 'downloads',
                label: 'Téléchargements',
                icon: 'download',
                path: ['/workspace/downloads'],
            },
        ]);
        fixture.componentRef.setInput('activeTab', 'movies');
        fixture.detectChanges();
        const emit = jest.spyOn(fixture.componentInstance.tabSelected, 'emit');
        const tab = (key: string) =>
            fixture.nativeElement.querySelector(
                `[data-test-id="bar-tab-${key}"]`
            ) as HTMLAnchorElement;

        const movies = tab('movies');
        expect(movies.getAttribute('aria-disabled')).toBe('true');
        expect(movies.getAttribute('href')).toBeNull();
        expect(movies.classList).toContain('is-disabled');
        expect(movies.classList).not.toContain('is-active');
        expect(movies.getAttribute('aria-current')).toBeNull();
        movies.click();
        expect(emit).not.toHaveBeenCalled();

        const downloads = tab('downloads');
        expect(downloads.getAttribute('aria-disabled')).toBeNull();
        expect(downloads.getAttribute('href')).toBe('/workspace/downloads');
        expect(downloads.classList).not.toContain('is-disabled');
        downloads.click();
        expect(emit).toHaveBeenCalledTimes(1);
        expect(emit).toHaveBeenCalledWith('downloads');
    });

    describe('server status', () => {
        const instance = {
            service: 'iptvnator',
            apiVersion: 1,
            instanceId: 'i',
            storage: 'server',
            auth: 'none',
        } as const;
        const indicator = (): HTMLElement | null =>
            fixture.nativeElement.querySelector(
                '[data-test-id="rail-server-status"]'
            );

        it('hides the indicator without server storage', () => {
            fixture.detectChanges();

            expect(indicator()).toBeNull();
        });

        it('shows the connection state and links to Settings → Server', () => {
            const status = TestBed.inject(ServerStorageStatusService);
            status.activate(instance, () => undefined);
            fixture.detectChanges();

            expect(indicator()?.dataset['state']).toBe('online');
            expect(indicator()?.getAttribute('href')).toBe(
                '/workspace/settings/server'
            );

            status.reportOffline();
            fixture.detectChanges();

            expect(indicator()?.dataset['state']).toBe('offline');
            // C82 C: the registry draws it (svgIcon), so its name, not a ligature.
            expect(
                indicator()
                    ?.querySelector('mat-icon')
                    ?.getAttribute('data-mat-icon-name')
            ).toBe('cloud_off');
            expect(indicator()?.getAttribute('aria-label')).toBe(
                'SERVER_STORAGE.STATUS_OFFLINE'
            );
        });
    });
});
