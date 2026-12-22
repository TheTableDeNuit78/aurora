import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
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
            providers: [provideRouter(routes)],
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
                expect(lines[0].textContent?.replace(/\s+/g, ' ').trim()).toBe(
                    [
                        'HOME.PLAYLISTS.SOURCES_WELCOME_RESTORE_QUESTION',
                        'HOME.PLAYLISTS.SOURCES_WELCOME_RESTORE_LINK',
                        'HOME.PLAYLISTS.SOURCES_WELCOME_RESTORE_HINT',
                    ].join(' ')
                );
                expect(link.querySelector('mat-icon')).not.toBeNull();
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

    it('sits under the dashboard button, before the feature cards', () => {
        const el = render('welcome-dashboard').nativeElement as HTMLElement;
        const hero = el.querySelector('.welcome-dashboard__hero');
        const button = el.querySelector('.welcome-dashboard__cta');
        const line = el.querySelector('.welcome-restore');
        const cards = el.querySelector('.welcome-dashboard__cards');
        expect(hero?.contains(line)).toBe(true);
        expect(follows(button, line)).toBe(true);
        expect(button?.contains(line)).toBe(false);
        expect(follows(line, cards)).toBe(true);
        expect(cards?.contains(line)).toBe(false);
    });

    it('sits under the grid of sources, never inside a card', () => {
        const el = render('welcome-sources').nativeElement as HTMLElement;
        const grid = el.querySelector('.welcome-sources__grid');
        const line = el.querySelector('.welcome-restore');
        expect(grid).not.toBeNull();
        expect(line).not.toBeNull();
        expect(follows(grid, line)).toBe(true);
        expect(grid?.contains(line)).toBe(false);
    });

    it('offers no backup link on the no-data screen', () => {
        const el = render('no-data').nativeElement as HTMLElement;
        expect(
            el.querySelector('[data-test-id="welcome-restore-backup"]')
        ).toBeNull();
        expect(el.querySelector('.welcome-restore')).toBeNull();
    });
});
