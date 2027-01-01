import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import {
    M3uPlaylistsShownService,
    StalkerPortalsShownService,
} from '@iptvnator/m3u-state';
import { DataService, SettingsStore } from '@iptvnator/services';
import {
    NavigationEnd,
    provideRouter,
    Router,
    type Routes,
} from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { EmptyStateComponent, EmptyStateType } from './empty-state.component';

@Component({ template: '' })
class SettingsSectionStubComponent {}

describe('EmptyStateComponent', () => {
    const render = (type: EmptyStateType, routes: Routes = []) => {
        TestBed.configureTestingModule({
            imports: [EmptyStateComponent, TranslateModule.forRoot()],
            providers: [
                provideRouter(routes),
                // The welcome (3B-BIENVENUE-MAQUETTE) checks and adds.
                {
                    provide: DataService,
                    useValue: {
                        sendIpcEvent: jest.fn(),
                        probePlaylistUrl: jest.fn(),
                        fetchPlaylistDefinition: jest.fn(),
                    },
                },
                { provide: Store, useValue: { dispatch: jest.fn() } },
                {
                    provide: SettingsStore,
                    useValue: {
                        showFrenchContentOnly: signal(true),
                        updateSettings: jest.fn(),
                        getSettings: () => ({}),
                    },
                },
                // « Portails Stalker » (C546 D): its link drawn here.
                {
                    provide: StalkerPortalsShownService,
                    useValue: { shown: signal(true) },
                },
                {
                    provide: M3uPlaylistsShownService,
                    useValue: { shown: signal(true) },
                },
            ],
        });
        const fixture = TestBed.createComponent(EmptyStateComponent);
        fixture.componentRef.setInput('type', type);
        fixture.detectChanges();
        return fixture;
    };

    const follows = (first: Element | null, second: Element | null) =>
        ((first?.compareDocumentPosition(second as Node) ?? 0) &
            Node.DOCUMENT_POSITION_FOLLOWING) ===
        Node.DOCUMENT_POSITION_FOLLOWING;

    // 3B-SAUVEGARDE-1ER-ECRAN: the real first screen is the dashboard's
    // welcome (no source yet); the Sources welcome keeps its line too.
    describe.each<EmptyStateType>(['welcome-dashboard', 'welcome-sources'])(
        'the %s first screen, with no source',
        (type) => {
            it('offers to take a backup back, in Settings → Backup and data', () => {
                const el = render(type).nativeElement as HTMLElement;

                const links = el.querySelectorAll(
                    'a[data-test-id="welcome-restore-backup"]'
                );
                expect(links).toHaveLength(1);
                const link = links[0];
                expect(link.getAttribute('href')).toBe(
                    '/workspace/settings/backup'
                );

                // Old Aurora's words, in one line: the question, the link,
                // then what the file brings back — each part apart.
                expect(link.textContent?.trim()).toBe(
                    'HOME.PLAYLISTS.SOURCES_WELCOME_RESTORE_LINK'
                );
                const lines = el.querySelectorAll('.welcome-restore');
                expect(lines).toHaveLength(1);
                expect(
                    lines[0].classList.contains('welcome-restore--phone-app')
                ).toBe(false);
                expect(lines[0].textContent?.replace(/\s+/g, ' ').trim()).toBe(
                    [
                        'HOME.PLAYLISTS.SOURCES_WELCOME_RESTORE_QUESTION',
                        'HOME.PLAYLISTS.SOURCES_WELCOME_RESTORE_LINK',
                        'HOME.PLAYLISTS.SOURCES_WELCOME_RESTORE_HINT',
                    ].join(' ')
                );
                expect(link.querySelector('mat-icon')).not.toBeNull();
            });

            // The mobile app, 4.2: a new phone takes the PC's backup from
            // Firebase; a browser's phone keeps the line hidden.
            it('names Firebase in the phone app, never a file to drop', () => {
                const app = globalThis as { AuroraPhone?: unknown };
                app.AuroraPhone = { tell: jest.fn() };
                try {
                    const el = render(type).nativeElement as HTMLElement;
                    const line = el.querySelector(
                        '.welcome-restore--phone-app'
                    );
                    expect(line?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
                        [
                            'HOME.PLAYLISTS.PHONE_WELCOME_RESTORE_QUESTION',
                            'HOME.PLAYLISTS.SOURCES_WELCOME_RESTORE_LINK',
                            'HOME.PLAYLISTS.PHONE_WELCOME_RESTORE_HINT',
                        ].join(' ')
                    );
                    expect(line?.querySelector('a')?.getAttribute('href')).toBe(
                        '/workspace/settings/backup'
                    );
                } finally {
                    delete app.AuroraPhone;
                }
            });

            it('opens one page in the window, even clicked twice', async () => {
                const fixture = render(type, [
                    {
                        path: 'workspace/settings/:section',
                        component: SettingsSectionStubComponent,
                    },
                ]);
                const router = TestBed.inject(Router);
                const arrivals: string[] = [];
                router.events.subscribe((event) => {
                    if (event instanceof NavigationEnd) {
                        arrivals.push(event.urlAfterRedirects);
                    }
                });
                const link = (
                    fixture.nativeElement as HTMLElement
                ).querySelector<HTMLAnchorElement>(
                    'a[data-test-id="welcome-restore-backup"]'
                );
                // Never a second window: the link stays in this one.
                expect(link?.getAttribute('target')).toBeNull();

                link?.click();
                await fixture.whenStable();
                link?.click();
                await fixture.whenStable();

                expect(router.url).toBe('/workspace/settings/backup');
                expect(arrivals).toEqual(['/workspace/settings/backup']);
            });
        }
    );

    // 3B-BIENVENUE-MAQUETTE (13): both first screens are the welcome of the
    // maquette; IPTVnator's hero and cards are gone. The backup line (14)
    // moved from under the hero's button / the grid of sources to under the
    // left card, never inside it.
    it.each(['welcome-dashboard', 'welcome-sources'] as const)(
        '%s shows the welcome of the maquette, the backup line under its card',
        (type) => {
            const el = render(type).nativeElement as HTMLElement;
            const welcome = el.querySelector(
                '[data-test-id="welcome-account"]'
            );
            expect(welcome).not.toBeNull();
            expect(el.querySelector('.welcome-dashboard__hero')).toBeNull();
            expect(el.querySelector(`.empty-state.${type}`)).not.toBeNull();
            const card = el.querySelector('.welcome-card');
            const line = el.querySelector('.welcome-restore');
            expect(welcome?.contains(line)).toBe(true);
            expect(follows(card, line)).toBe(true);
            expect(card?.contains(line)).toBe(false);
        }
    );

    it('relays the add dialog asked by the welcome', () => {
        const fixture = render('welcome-sources');
        const asked: unknown[] = [];
        fixture.componentInstance.addPlaylistClicked.subscribe((type) =>
            asked.push(type)
        );
        const el = fixture.nativeElement as HTMLElement;
        (
            el.querySelector('[data-test-id="welcome-stalker"]') as HTMLElement
        ).click();
        expect(asked).toEqual(['stalker']);
    });

    // #2162 (Hugo, 7 Dec 2026 at 17:19: « il prend pas toute la fenetre »):
    // the two welcomes mark their host, which then fills its page; the
    // no-data screen keeps its own box.
    it.each([
        ['welcome-dashboard', true],
        ['welcome-sources', true],
        ['no-data', false],
    ] as const)('%s marks its host to fill the page: %s', (type, fills) => {
        const el = render(type).nativeElement as HTMLElement;
        expect(el.classList.contains('empty-state-host--welcome')).toBe(fills);
    });

    it('offers no backup link on the no-data screen', () => {
        const el = render('no-data').nativeElement as HTMLElement;
        expect(
            el.querySelector('[data-test-id="welcome-restore-backup"]')
        ).toBeNull();
        expect(el.querySelector('.welcome-restore')).toBeNull();
    });
});
