import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { BACKUP_STOPPED } from '@iptvnator/workspace/shell/util';
import { NEVER, of } from 'rxjs';
import { TOUCH_PHONE_MEDIA } from '../../services/helpers/touch-phone';
import type {
    WorkspaceBarTab,
    WorkspaceBarTabKey,
} from '../../services/helpers/workspace-bar-tabs';
import { WorkspaceShellRailComponent } from './workspace-shell-rail.component';

/** A whole MediaQueryList, as the browser's. */
class FakeMediaQueryList extends EventTarget implements MediaQueryList {
    onchange: MediaQueryList['onchange'] = null;

    constructor(
        readonly media: string,
        readonly matches: boolean
    ) {
        super();
    }

    addListener(): void {
        // Deprecated: touchPhone() listens through addEventListener.
    }

    removeListener(): void {
        // Deprecated: touchPhone() listens through addEventListener.
    }
}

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
                        onLangChange: NEVER,
                        onTranslationChange: NEVER,
                        onDefaultLangChange: NEVER,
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

    // Idea 166: said by the bar until the Firebase backup runs again.
    it('puts a dot on the wheel while the backup is stopped, says so and opens its page', () => {
        const stopped = TestBed.inject(BACKUP_STOPPED);
        const wheel = () => {
            fixture.detectChanges();
            const link: HTMLAnchorElement = fixture.nativeElement.querySelector(
                '[data-test-id="bar-settings"]'
            );
            return {
                dot: !!link.querySelector('[data-test-id="bar-settings-dot"]'),
                href: link.getAttribute('href'),
                label: link.getAttribute('aria-label'),
            };
        };
        const usual = {
            dot: false,
            href: '/workspace/settings',
            label: 'WORKSPACE.SHELL.OPEN_SETTINGS',
        };
        expect(wheel()).toEqual(usual);

        stopped.set('sign-in');
        expect(wheel()).toEqual({
            dot: true,
            href: '/workspace/settings/backup',
            label: 'WORKSPACE.SHELL.BAR.SETTINGS_BACKUP_STOPPED',
        });

        stopped.set(null);
        expect(wheel()).toEqual(usual);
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

    // M0: on a phone held upright, Accueil, Direct, Films and Séries are in
    // the bottom bar. M1: Favoris and Historique go behind the star, Comptes
    // into Réglages; the top bar writes no screen there.
    describe('on a phone', () => {
        const original = Object.getOwnPropertyDescriptor(
            globalThis,
            'matchMedia'
        );
        const topTab = (key: WorkspaceBarTabKey): WorkspaceBarTab => ({
            key,
            label: key,
            icon: key,
            path: ['/workspace', key],
        });
        const TOP_TABS = (
            [
                'home',
                'movies',
                'series',
                'live',
                'favorites',
                'history',
                'accounts',
            ] as const
        ).map(topTab);

        function railFixture(
            phone: boolean,
            activeTab: WorkspaceBarTabKey | null = null,
            tabs: WorkspaceBarTab[] = TOP_TABS
        ): ComponentFixture<WorkspaceShellRailComponent> {
            const matchMedia = (query: string): MediaQueryList =>
                new FakeMediaQueryList(
                    query,
                    phone && query === TOUCH_PHONE_MEDIA
                );
            Object.defineProperty(globalThis, 'matchMedia', {
                configurable: true,
                writable: true,
                value: matchMedia,
            });
            const rail = TestBed.createComponent(WorkspaceShellRailComponent);
            rail.componentRef.setInput('tabs', tabs);
            rail.componentRef.setInput('activeTab', activeTab);
            rail.detectChanges();
            return rail;
        }

        function railOn(phone: boolean): WorkspaceShellRailComponent {
            return railFixture(phone).componentInstance;
        }

        const star = (rail: ComponentFixture<WorkspaceShellRailComponent>) =>
            (
                rail.nativeElement as HTMLElement
            ).querySelector<HTMLAnchorElement>(
                '[data-test-id="bar-favorites"]'
            );

        afterEach(() => {
            if (original) {
                Object.defineProperty(globalThis, 'matchMedia', original);
            } else {
                Reflect.deleteProperty(globalThis, 'matchMedia');
            }
        });

        it('leaves the four screens of the bottom bar out of the top one, Favoris and Historique behind the star, Comptes in Réglages', () => {
            const rail = railFixture(true);
            const component = rail.componentInstance;
            const host = rail.nativeElement as HTMLElement;

            expect(component.barTabs().map((tab) => tab.key)).toEqual([]);
            expect(component.pinnedTab()).toBeNull();
            expect(
                host
                    .querySelector('[data-test-id="bar-favorites"]')
                    ?.getAttribute('href')
            ).toBe('/workspace/favorites');
            // Just before the wheel, as the mock-up draws it.
            expect(
                star(rail)?.nextElementSibling?.getAttribute('data-test-id')
            ).toBe('bar-settings');
        });

        it('draws no star off the phone', () => {
            const host = railFixture(false).nativeElement as HTMLElement;

            expect(
                host.querySelector('[data-test-id="bar-favorites"]')
            ).toBeNull();
        });

        it('lights the star on Favoris and on Historique only', () => {
            const onFavorites = star(railFixture(true, 'favorites'));
            expect(onFavorites?.classList).toContain('is-active');
            expect(onFavorites?.getAttribute('aria-current')).toBe('page');

            const host = railFixture(true, 'history')
                .nativeElement as HTMLElement;
            expect(
                host
                    .querySelector('[data-test-id="bar-favorites"]')
                    ?.getAttribute('aria-current')
            ).toBe('page');

            const onMovies = star(railFixture(true, 'movies'));
            expect(onMovies?.classList).not.toContain('is-active');
            expect(onMovies?.getAttribute('aria-current')).toBeNull();
        });

        it('selects Favoris through the shell when the star is touched, as a tab does', () => {
            const rail = railFixture(true);
            const emit = jest.spyOn(rail.componentInstance.tabSelected, 'emit');

            star(rail)?.click();

            expect(emit).toHaveBeenCalledTimes(1);
            expect(emit).toHaveBeenCalledWith('favorites');
        });

        // No account yet (buildNoAccountBarTabs): Favoris is greyed, so the
        // star, which would lead nowhere, is not drawn.
        it('draws no star while Favoris is greyed', () => {
            const greyed = TOP_TABS.map((tab) => ({ ...tab, disabled: true }));

            expect(star(railFixture(true, null, greyed))).toBeNull();
        });

        it('keeps them in the top bar off the phone', () => {
            const component = railOn(false);

            expect(component.barTabs().map((tab) => tab.key)).toEqual([
                'home',
                'movies',
                'series',
                'live',
                'favorites',
                'history',
            ]);
            expect(component.pinnedTab()?.key).toBe('accounts');
        });

        // The phone's mock-ups (Hugo, 7 Dec 2026 at 19:53, #2170): no « ⋯ »
        // while it would hold only « Playlists M3U » (a filter of Comptes);
        // an account's own pages keep it.
        it('draws no « ⋯ » on a phone unless it holds an account page', () => {
            const m3u: WorkspaceBarTab = {
                ...topTab('m3u'),
                icon: 'playlist_play',
                moreOnly: true,
            };
            const zone = (
                rail: ComponentFixture<WorkspaceShellRailComponent>
            ) =>
                (rail.nativeElement as HTMLElement).querySelector(
                    '.rail-more-zone'
                );

            const phone = railFixture(true, null, [...TOP_TABS, m3u]);
            expect(zone(phone)?.hasAttribute('hidden')).toBe(true);

            const desk = railFixture(false, null, [...TOP_TABS, m3u]);
            expect(zone(desk)?.hasAttribute('hidden')).toBe(false);

            const withGroups = railFixture(true, null, [...TOP_TABS, m3u]);
            withGroups.componentRef.setInput('moreLinks', [
                { icon: 'live_tv', tooltip: 'Groups', path: ['/groups'] },
            ]);
            withGroups.detectChanges();
            expect(zone(withGroups)?.hasAttribute('hidden')).toBe(false);
        });

        it('leaves the left end to Back on a child page: « Aurora » and the star step aside', () => {
            const brand = (
                rail: ComponentFixture<WorkspaceShellRailComponent>
            ) =>
                (rail.nativeElement as HTMLElement).querySelector(
                    '[data-test-id="bar-brand"]'
                );
            const child = railFixture(true);
            child.componentRef.setInput('hasPageBack', true);
            child.detectChanges();
            expect(brand(child)?.classList).toContain('is-yielding');
            expect(star(child)).toBeNull();

            const top = railFixture(true);
            expect(brand(top)?.classList).not.toContain('is-yielding');
            expect(star(top)).not.toBeNull();

            const desk = railFixture(false);
            desk.componentRef.setInput('hasPageBack', true);
            desk.detectChanges();
            expect(brand(desk)?.classList).not.toContain('is-yielding');
        });

        // T-ENTETE, 2nd step (#2170): « ‹ Favoris » alone, as `favoris.html`.
        it('leaves a titled screen Back and its name alone: no « ⋯ », no cog', () => {
            const cog = (rail: ComponentFixture<WorkspaceShellRailComponent>) =>
                (rail.nativeElement as HTMLElement).querySelector(
                    '[data-test-id="bar-settings"]'
                );
            const zone = (
                rail: ComponentFixture<WorkspaceShellRailComponent>
            ) =>
                (rail.nativeElement as HTMLElement).querySelector(
                    '.rail-more-zone'
                );
            // An account page would put « ⋯ » back on a phone.
            const titled = railFixture(true);
            titled.componentRef.setInput('moreLinks', [
                { icon: 'live_tv', tooltip: 'Groups', path: ['/groups'] },
            ]);
            titled.detectChanges();
            expect(zone(titled)?.hasAttribute('hidden')).toBe(false);
            expect(cog(titled)).not.toBeNull();

            titled.componentRef.setInput('hasPageBack', true);
            titled.componentRef.setInput('pageTitled', true);
            titled.detectChanges();
            expect(zone(titled)?.hasAttribute('hidden')).toBe(true);
            expect(cog(titled)).toBeNull();
            expect(star(titled)).toBeNull();
        });

        // 3R-LECTEUR-RETOUR-COUVRE-TITRE-DEFILE-F4 (seen by the 4 on 12 Dec
        // 2026 at 23:46: « Retour » over « En lecture » and the title): the
        // band where Back hangs takes the bar's background while a page runs
        // under them, clear as the bar over the image; on a phone, Back is in
        // the bar's own line — no band.
        it('lends the band under the bar its background on a PC page with Back that runs under it, clear over the image', () => {
            const state = {
                overContent: true,
                hasPageBack: true,
                overShowcase: false,
            };
            const bandOf = (phone: boolean, inputs: typeof state) => {
                const rail = railFixture(phone);
                rail.componentRef.setInput('overContent', inputs.overContent);
                rail.componentRef.setInput('hasPageBack', inputs.hasPageBack);
                rail.componentRef.setInput('overShowcase', inputs.overShowcase);
                rail.detectChanges();
                const host = rail.nativeElement as HTMLElement;
                return [
                    host.classList.contains('back-band'),
                    host.classList.contains('back-band--clear'),
                ];
            };

            expect(bandOf(false, state)).toEqual([true, false]);
            expect(bandOf(false, { ...state, overShowcase: true })).toEqual([
                true,
                true,
            ]);
            expect(bandOf(false, { ...state, hasPageBack: false })).toEqual([
                false,
                false,
            ]);
            expect(bandOf(false, { ...state, overContent: false })).toEqual([
                false,
                false,
            ]);
            expect(
                bandOf(false, {
                    ...state,
                    overContent: false,
                    overShowcase: true,
                })
            ).toEqual([false, false]);
            expect(bandOf(true, state)).toEqual([false, false]);
        });
    });
});
