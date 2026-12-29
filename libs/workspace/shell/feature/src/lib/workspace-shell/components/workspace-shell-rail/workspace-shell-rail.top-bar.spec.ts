import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MatTooltip } from '@angular/material/tooltip';
import { provideRouter, Router } from '@angular/router';
import { BAR_PAGE_AHEAD } from '@iptvnator/workspace/shell/util';
import { TranslateService } from '@ngx-translate/core';
import { NEVER, of } from 'rxjs';
import {
    buildWorkspaceBarTabs,
    buildWorkspaceMoreTabs,
    type WorkspaceBarTab,
    type WorkspaceBarTabKey,
    type WorkspaceBarTabsInput,
} from '../../services/helpers/workspace-bar-tabs';
import { WorkspaceShellRailComponent } from './workspace-shell-rail.component';

/**
 * The old Aurora's single top bar (Hugo, 17 Nov 2026 at 14:09: "tu fais
 * vraiment comme avant"; `notes/ecrans-ancien/barre.md`): "Aurora", its
 * screens written while they fit, what the width cannot fit hidden in place
 * and listed under "More" ("priority+"). The browser reports what overflows;
 * this fake observer plays the browser.
 */
class FakeIntersectionObserver {
    static instances: FakeIntersectionObserver[] = [];
    readonly targets: HTMLElement[] = [];
    disconnected = false;

    constructor(
        private readonly callback: IntersectionObserverCallback,
        readonly options?: IntersectionObserverInit
    ) {
        FakeIntersectionObserver.instances.push(this);
    }

    static last(): FakeIntersectionObserver {
        return FakeIntersectionObserver.instances[
            FakeIntersectionObserver.instances.length - 1
        ];
    }

    observe(target: HTMLElement): void {
        this.targets.push(target);
    }

    unobserve(): void {
        // Not used by the bar.
    }

    disconnect(): void {
        this.disconnected = true;
    }

    takeRecords(): IntersectionObserverEntry[] {
        return [];
    }

    /** Reports each observed tab's visible share, by its key. */
    report(ratios: Record<string, number>): void {
        const entries = this.targets
            .filter((target) => target.dataset['railKey']! in ratios)
            .map(
                (target) =>
                    ({
                        target,
                        intersectionRatio: ratios[target.dataset['railKey']!],
                    }) as unknown as IntersectionObserverEntry
            );
        this.callback(entries, this as unknown as IntersectionObserver);
    }
}

@Component({
    template: '',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
class EmptyPage {}

const TABS: WorkspaceBarTab[] = [
    {
        key: 'home',
        label: 'Accueil',
        icon: 'home',
        path: ['/workspace/dashboard'],
    },
    {
        key: 'favorites',
        label: 'Favoris',
        icon: 'favorite',
        path: ['/workspace/global-favorites'],
    },
    {
        key: 'downloads',
        label: 'Téléchargements',
        icon: 'download',
        path: ['/workspace/downloads'],
    },
    {
        key: 'history',
        label: 'Historique',
        icon: 'history',
        path: ['/workspace/global-recent'],
    },
];

describe('WorkspaceShellRailComponent — the top bar', () => {
    let fixture: ComponentFixture<WorkspaceShellRailComponent>;
    const realObserver = globalThis.IntersectionObserver;

    const element = (): HTMLElement => fixture.nativeElement;
    const tab = (key: string): HTMLAnchorElement =>
        element().querySelector(
            `[data-rail-key="${key}"]`
        ) as HTMLAnchorElement;
    const more = (): HTMLElement =>
        element().querySelector('[data-test-id="rail-more"]') as HTMLElement;
    const panel = (): HTMLElement =>
        element().querySelector(
            '[data-test-id="rail-more-panel"]'
        ) as HTMLElement;
    const moreZone = (): HTMLElement =>
        element().querySelector('.rail-more-zone') as HTMLElement;
    const panelLabels = (): string[] =>
        [
            ...panel().querySelectorAll('.rail-more-link span:not(.bar-badge)'),
        ].map((span) => span.textContent?.trim() ?? '');

    async function render(): Promise<void> {
        await TestBed.configureTestingModule({
            imports: [WorkspaceShellRailComponent],
            providers: [
                provideRouter([{ path: '**', component: EmptyPage }]),
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: NEVER,
                        onTranslationChange: NEVER,
                        onDefaultLangChange: NEVER,
                        currentLang: 'fr',
                        defaultLang: 'fr',
                    },
                },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(WorkspaceShellRailComponent);
        fixture.componentRef.setInput('tabs', TABS);
        fixture.componentRef.setInput('activeTab', 'favorites');
        fixture.detectChanges();
        await fixture.whenStable();
    }

    beforeEach(() => {
        FakeIntersectionObserver.instances = [];
        (globalThis as { IntersectionObserver: unknown }).IntersectionObserver =
            FakeIntersectionObserver;
    });

    afterEach(() => {
        (globalThis as { IntersectionObserver: unknown }).IntersectionObserver =
            realObserver;
    });

    it('opens with the app name, a link home', async () => {
        await render();
        const brand = element().querySelector(
            '.app-rail > :first-child'
        ) as HTMLAnchorElement;
        expect(brand.dataset['testId']).toBe('bar-brand');
        expect(brand.textContent?.trim()).toBe('Aurora');
        expect(brand.getAttribute('href')).toBe('/workspace/dashboard');
    });

    it('writes the screens in their order, the open one marked', async () => {
        await render();
        const tabs = [...element().querySelectorAll('.bar-tab')];
        expect(tabs.map((anchor) => anchor.textContent?.trim())).toEqual([
            'Accueil',
            'Favoris',
            'Téléchargements',
            'Historique',
        ]);
        expect(tab('favorites').getAttribute('aria-current')).toBe('page');
        expect(tab('favorites').querySelector('.bar-pastille')).not.toBeNull();
        expect(tab('home').hasAttribute('aria-current')).toBe(false);
        expect(tab('history').getAttribute('href')).toBe(
            '/workspace/global-recent'
        );
    });

    // 5-ONGLET-S-ALLUME-AU-CLIC-F1: the tab clicked is lit before its page is
    // there, for the eye alone — `aria-current` says the page really open.
    it('lights the tab just clicked alone, its page still on the way', async () => {
        await render();
        fixture.componentRef.setInput('openingTab', 'home');
        fixture.detectChanges();
        const lit = () =>
            [...element().querySelectorAll<HTMLElement>('.is-active')].map(
                (link) => link.dataset['testId']
            );
        expect(lit()).toEqual(['bar-tab-home']);
        expect(tab('home').querySelector('.bar-pastille')).not.toBeNull();
        expect(tab('favorites').querySelector('.bar-pastille')).toBeNull();
        expect(tab('home').hasAttribute('aria-current')).toBe(false);
        expect(tab('favorites').getAttribute('aria-current')).toBe('page');

        // From the Settings, their wheel goes out with the click too.
        fixture.componentRef.setInput('isSettingsRoute', true);
        fixture.detectChanges();
        expect(lit()).toEqual(['bar-tab-home']);

        // Under « ⋯ », its button is lit with it.
        FakeIntersectionObserver.last().report({ home: 0 });
        fixture.detectChanges();
        expect(more().classList).toContain('is-active');

        // The page never came: the open one has the light again.
        fixture.componentRef.setInput('isSettingsRoute', false);
        fixture.componentRef.setInput('openingTab', null);
        fixture.detectChanges();
        expect(tab('favorites').classList).toContain('is-active');
        expect(more().classList).not.toContain('is-active');
    });

    // No tab of the real bar has a query any more (C125 took the recordings'
    // `filter=recording`); one that has keeps it in its link.
    it('writes a tab’s query into its link', async () => {
        await render();
        fixture.componentRef.setInput('tabs', [
            { ...TABS[2], queryParams: { view: 'disk' } },
        ]);
        fixture.detectChanges();
        expect(tab('downloads').getAttribute('href')).toBe(
            '/workspace/downloads?view=disk'
        );
    });

    it('hands a plain click to the shell, and keeps a modified one for the browser', async () => {
        await render();
        const selected: string[] = [];
        fixture.componentInstance.tabSelected.subscribe((key) =>
            selected.push(key)
        );

        const plain = new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
        });
        tab('home').dispatchEvent(plain);
        expect(plain.defaultPrevented).toBe(true);

        const withCtrl = new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            ctrlKey: true,
        });
        tab('home').dispatchEvent(withCtrl);
        expect(withCtrl.defaultPrevented).toBe(false);
        expect(selected).toEqual(['home']);
    });

    it('counts the downloads on their tab, hidden from the name', async () => {
        await render();
        fixture.componentRef.setInput('downloadsCount', 3);
        fixture.detectChanges();
        const badge = tab('downloads').querySelector(
            '[data-test-id="global-download-count"]'
        );
        expect(badge?.textContent?.trim()).toBe('3');
        expect(badge?.getAttribute('aria-hidden')).toBe('true');
    });

    it('watches every tab inside the bar frame', async () => {
        await render();
        const observer = FakeIntersectionObserver.last();
        expect(observer.options?.root).toBe(
            element().querySelector('.rail-scroller')
        );
        expect(observer.targets.map((t) => t.dataset['railKey'])).toEqual(
            TABS.map((t) => t.key)
        );
    });

    it('hides a tab the width cannot fit and lists it under More', async () => {
        await render();
        expect(panelLabels()).not.toContain('Historique');

        FakeIntersectionObserver.last().report({
            home: 1,
            favorites: 1,
            downloads: 1,
            history: 0.4,
        });
        fixture.detectChanges();

        expect(tab('history').classList).toContain('is-overflowing');
        expect(tab('home').classList).not.toContain('is-overflowing');
        expect(more().getAttribute('aria-label')).toBe('SHOW_MORE');
        expect(more().getAttribute('popovertarget')).toBe('rail-more-panel');
        expect(panelLabels()).toContain('Historique');

        // A second one, later: both listed, in the bar's order. The web e2e
        // @barre-ordre most often hides one alone, which has no order.
        FakeIntersectionObserver.last().report({ downloads: 0 });
        fixture.detectChanges();
        expect(panelLabels()).toEqual(['Téléchargements', 'Historique']);
    });

    // 5-FAVORIS-HISTORIQUE-DES-LE-SURVOL-F3: both lists were asked at the click.
    it('asks for Favoris and Historique as the pointer or the keyboard reaches their tab, before any click', async () => {
        const asked = jest.fn();
        TestBed.overrideProvider(BAR_PAGE_AHEAD, { useValue: asked });
        await render();
        const reach = (target: Element, event = 'pointerenter') =>
            target.dispatchEvent(new Event(event));

        // Favoris is the page on screen; the others have no list to read.
        for (const key of ['home', 'favorites', 'downloads']) reach(tab(key));
        expect(asked).not.toHaveBeenCalled();
        reach(tab('history'));
        expect(asked.mock.calls).toEqual([['recent']]);

        fixture.componentRef.setInput('activeTab', 'home');
        fixture.detectChanges();
        reach(tab('favorites'));
        expect(asked).toHaveBeenLastCalledWith('favorites');
        expect(asked).toHaveBeenCalledTimes(2);

        // A click focuses the link as well: only the keyboard's frame asks.
        const framed = jest.spyOn(tab('history'), 'matches');
        framed.mockReturnValue(false);
        reach(tab('history'), 'focus');
        expect(asked).toHaveBeenCalledTimes(2);
        framed.mockReturnValue(true);
        reach(tab('history'), 'focus');
        expect(framed).toHaveBeenLastCalledWith(':focus-visible');
        expect(asked.mock.calls.slice(2)).toEqual([['recent']]);

        // Under « ⋯ » too.
        FakeIntersectionObserver.last().report({ history: 0 });
        fixture.detectChanges();
        reach(panel().querySelector('[data-test-id="rail-more-tab-history"]')!);
        expect(asked.mock.calls.slice(3)).toEqual([['recent']]);

        // Greyed out, a click on it opens nothing.
        fixture.componentRef.setInput('tabs', [{ ...TABS[1], disabled: true }]);
        fixture.detectChanges();
        reach(tab('favorites'));
        expect(asked).toHaveBeenCalledTimes(4);

        // 5-FILMS-1ER-CLIC-DESSIN-VIDE-F3: what a catalog's tab asks is good for
        // a moment, so once more as the button goes down; a list, never.
        asked.mockClear();
        fixture.componentRef.setInput('tabs', [
            TABS[3],
            { ...TABS[0], key: 'movies' },
        ]);
        fixture.detectChanges();
        reach(tab('movies'));
        reach(tab('movies'), 'pointerdown');
        reach(tab('history'), 'pointerdown');
        expect(asked.mock.calls).toEqual([['catalog'], ['catalog']]);
    });

    it('moves the downloads count onto More with its tab', async () => {
        await render();
        fixture.componentRef.setInput('downloadsCount', 2);
        FakeIntersectionObserver.last().report({ downloads: 0 });
        fixture.detectChanges();
        expect(
            more()
                .querySelector('[data-test-id="rail-more-download-count"]')
                ?.textContent?.trim()
        ).toBe('2');
    });

    it('shows More as open while the open screen sits under it', async () => {
        await render();
        FakeIntersectionObserver.last().report({ home: 0 });
        fixture.detectChanges();
        expect(more().classList).not.toContain('is-active');

        FakeIntersectionObserver.last().report({ favorites: 0 });
        fixture.detectChanges();
        expect(more().classList).toContain('is-active');
    });

    it('starts over with the new tabs when they change', async () => {
        await render();
        const first = FakeIntersectionObserver.last();
        first.report({ history: 0 });
        fixture.detectChanges();

        fixture.componentRef.setInput('tabs', TABS.slice(0, 2));
        fixture.detectChanges();
        await fixture.whenStable();

        expect(first.disconnected).toBe(true);
        const second = FakeIntersectionObserver.last();
        expect(second).not.toBe(first);
        expect(second.targets).toHaveLength(2);
        second.report({ home: 1, favorites: 1 });
        fixture.detectChanges();
        expect(panelLabels()).not.toContain('Historique');
    });

    // The keyboard list, always there, left « ⋯ » (Hugo, 18 Dec 2026 at
    // 23:19; 3R-ENLEVER-RACCOURCIS-ET-TOUCHES-F4): nothing under it, no « ⋯ ».
    it('shows « ⋯ » only while a screen does not fit or a page waits there', async () => {
        await render();
        const observer = FakeIntersectionObserver.last();
        observer.report({ home: 1, favorites: 1, downloads: 1, history: 1 });
        fixture.detectChanges();
        expect(panelLabels()).toEqual([]);
        expect(moreZone().hidden).toBe(true);

        observer.report({ history: 0.4 });
        fixture.detectChanges();
        expect(panelLabels()).toEqual(['Historique']);
        expect(moreZone().hidden).toBe(false);

        observer.report({ history: 1 });
        fixture.detectChanges();
        expect(moreZone().hidden).toBe(true);

        fixture.componentRef.setInput('moreLinks', [
            { icon: 'live_tv', tooltip: 'Chaînes', path: ['/workspace'] },
        ]);
        fixture.detectChanges();
        expect(panelLabels()).toEqual(['Chaînes']);
        expect(moreZone().hidden).toBe(false);
    });

    it('silences the More tooltip while its panel is open, so Escape reaches the panel', async () => {
        await render();
        const tooltip = fixture.debugElement
            .query(By.css('[data-test-id="rail-more"]'))
            .injector.get(MatTooltip);
        const toggle = (newState: 'open' | 'closed') =>
            panel().dispatchEvent(
                Object.assign(new Event('toggle'), { newState })
            );
        expect(tooltip.disabled).toBe(false);

        toggle('open');
        fixture.detectChanges();
        expect(tooltip.disabled).toBe(true);

        toggle('closed');
        fixture.detectChanges();
        expect(tooltip.disabled).toBe(false);
    });

    it('gives the More tooltip the class its stylesheet hides from the frame the panel opens', async () => {
        // R3-bulle-plus: `toggle` comes a task late and Material fades the
        // tooltip out over 75 ms, so the stylesheet hides `.rail-more-tip`
        // under `#rail-more-panel:popover-open` (the e2e aurora-top-bar checks
        // every frame).
        await render();
        const more = fixture.debugElement.query(
            By.css('[data-test-id="rail-more"]')
        );
        expect(more.injector.get(MatTooltip).tooltipClass).toBe(
            'rail-more-tip'
        );
        expect(more.nativeElement.getAttribute('popovertarget')).toBe(
            'rail-more-panel'
        );
        expect(panel().id).toBe('rail-more-panel');
    });

    it('marks the settings wheel on the settings page', async () => {
        await render();
        await TestBed.inject(Router).navigateByUrl('/workspace/settings');
        fixture.componentRef.setInput('isSettingsRoute', true);
        fixture.detectChanges();
        const wheel = element().querySelector('[data-test-id="bar-settings"]');
        expect(wheel?.classList).toContain('is-active');
        expect(wheel?.getAttribute('aria-current')).toBe('page');
    });

    it('marks the bar over the page and over the showcase', async () => {
        await render();
        const bar = element().querySelector('.app-rail') as HTMLElement;
        expect(bar.classList).not.toContain('is-over-content');
        expect(bar.classList).not.toContain('is-over-showcase');
        fixture.componentRef.setInput('overContent', true);
        fixture.detectChanges();
        expect(bar.classList).toContain('is-over-content');
        expect(bar.classList).not.toContain('is-over-showcase');
        fixture.componentRef.setInput('overShowcase', true);
        fixture.detectChanges();
        expect(bar.classList).toContain('is-over-showcase');
    });

    // 3B-COMPTES-VISIBLE (Hugo, 3 Dec 2026 at 11:47: « La barre du haut :
    // "Comptes" toujours visible, "Playlists M3U" passe sous "⋯" »). The tabs
    // are the real ones, as the shell's bar service hands them over.
    describe('« Comptes » always shown, « Playlists M3U » under « ⋯ »', () => {
        const translate = (key: string): string =>
            TestBed.inject(TranslateService).instant(key) as string;
        const railTabs = (noAccount: boolean): WorkspaceBarTab[] => {
            const input: WorkspaceBarTabsInput = {
                showDashboard: true,
                context: { provider: 'xtreams', playlistId: 'acc-1' },
                supportsDownloads: true,
                noAccount,
                translate,
            };
            return [
                ...buildWorkspaceBarTabs(input),
                ...buildWorkspaceMoreTabs(input),
            ];
        };
        const toggle = (newState: 'open' | 'closed') =>
            panel().dispatchEvent(
                Object.assign(new Event('toggle'), { newState })
            );

        async function renderWith(
            noAccount: boolean,
            activeTab: WorkspaceBarTabKey | null
        ): Promise<void> {
            await render();
            fixture.componentRef.setInput('tabs', railTabs(noAccount));
            fixture.componentRef.setInput('activeTab', activeTab);
            fixture.detectChanges();
            await fixture.whenStable();
        }

        it('draws « Comptes » after the frame, as the frame’s own tab', async () => {
            await renderWith(false, 'movies');
            const host = element();

            expect(
                host.querySelector(
                    '.rail-scroller [data-test-id="bar-tab-accounts"]'
                )
            ).toBeNull();
            expect(
                host.querySelector('[data-test-id="bar-tab-accounts"]')
            ).not.toBeNull();

            const accounts = tab('accounts');
            const frame = host.querySelector('.rail-scroller') as HTMLElement;
            expect(accounts.parentElement?.classList).toContain('rail-pinned');
            expect(accounts.parentElement?.previousElementSibling).toBe(frame);
            expect(accounts.className).toBe(tab('history').className);
            expect(accounts.getAttribute('href')).toBe('/workspace/sources');
            expect(accounts.textContent?.trim()).toBe(
                translate('WORKSPACE.SHELL.BAR.ACCOUNTS')
            );
            expect(frame.classList).toContain('has-pinned');
            // A screen reader still finds it in the bar's navigation.
            expect(accounts.id).toBe('rail-pinned-tab');
            expect(frame.getAttribute('aria-owns')).toBe(accounts.id);
            // The keyboard: the frame's screens, « Comptes », then « ⋯ ».
            expect(
                [
                    ...host.querySelectorAll(
                        'a.bar-tab, [data-test-id="rail-more"]'
                    ),
                ].map((stop) => stop.getAttribute('data-test-id'))
            ).toEqual([
                'bar-tab-home',
                'bar-tab-movies',
                'bar-tab-series',
                'bar-tab-live',
                'bar-tab-favorites',
                'bar-tab-downloads',
                'bar-tab-history',
                'bar-tab-accounts',
                'rail-more',
            ]);
        });

        it('never sends « Comptes » under « ⋯ », even when every watched tab overflows', async () => {
            await renderWith(false, 'movies');
            const component = fixture.componentInstance;
            const observer = FakeIntersectionObserver.last();
            const watched = observer.targets.map((t) => t.dataset['railKey']);
            expect(watched).not.toContain('accounts');
            expect(watched).not.toContain('m3u');

            observer.report(
                Object.fromEntries(watched.map((key) => [key as string, 0]))
            );
            fixture.detectChanges();
            expect(component.overflowKeys().has('accounts')).toBe(false);
            expect(component.overflowKeys().size).toBe(7);

            // A watcher that saw it anyway still keeps it in the bar.
            (
                observer as unknown as {
                    callback: IntersectionObserverCallback;
                }
            ).callback(
                [
                    {
                        target: tab('accounts'),
                        intersectionRatio: 0,
                    } as unknown as IntersectionObserverEntry,
                ],
                observer as unknown as IntersectionObserver
            );
            fixture.detectChanges();
            expect(component.overflowKeys().has('accounts')).toBe(false);
            expect(tab('accounts').classList).not.toContain('is-overflowing');
            // « ⋯ »: the hidden screens in the bar's order, then « Playlists
            // M3U » — « Comptes » never.
            expect(panelLabels()).toEqual([
                ...[
                    'HOME',
                    'MOVIES',
                    'SERIES',
                    'LIVE',
                    'FAVORITES',
                    'DOWNLOADS',
                    'HISTORY',
                ].map((key) => translate(`WORKSPACE.SHELL.BAR.${key}`)),
                translate('WORKSPACE.SHELL.BAR.M3U'),
            ]);
        });

        it('lists « Playlists M3U » under « ⋯ » with an account, never in the bar', async () => {
            await renderWith(false, 'movies');
            expect(panelLabels()).toEqual([
                translate('WORKSPACE.SHELL.BAR.M3U'),
            ]);
            expect(moreZone().hidden).toBe(false);
            expect(
                element().querySelector(
                    '[data-test-id="bar-tab-m3u"], [data-rail-key="m3u"]'
                )
            ).toBeNull();
            const entry = panel().querySelector(
                '[data-test-id="rail-more-tab-m3u"]'
            ) as HTMLAnchorElement;
            expect(entry.getAttribute('href')).toBe('/workspace/sources');
        });

        it('lists no « Playlists M3U » and pins nothing before an account', async () => {
            await renderWith(true, null);
            expect(panelLabels()).toEqual([]);
            expect(moreZone().hidden).toBe(true);
            expect(
                panel().querySelector('[data-test-id="rail-more-tab-m3u"]')
            ).toBeNull();
            expect(
                element().querySelector('[data-test-id="bar-tab-accounts"]')
            ).toBeNull();
            expect(element().querySelector('.rail-pinned')).toBeNull();
            const frame = element().querySelector('.rail-scroller');
            expect(frame).not.toBeNull();
            expect(frame?.classList).not.toContain('has-pinned');
            expect(frame?.hasAttribute('aria-owns')).toBe(false);
        });

        it('opens « Playlists M3U » from « ⋯ » as its tab did, and leaves a modified click to the browser', async () => {
            await renderWith(false, 'movies');
            const component = fixture.componentInstance;
            const selected: WorkspaceBarTabKey[] = [];
            component.tabSelected.subscribe((key) => selected.push(key));
            const entry = panel().querySelector(
                '[data-test-id="rail-more-tab-m3u"]'
            ) as HTMLAnchorElement;
            toggle('open');
            fixture.detectChanges();
            expect(component.moreOpen()).toBe(true);

            const plain = new MouseEvent('click', {
                bubbles: true,
                cancelable: true,
            });
            entry.dispatchEvent(plain);
            expect(plain.defaultPrevented).toBe(true);
            expect(selected).toEqual(['m3u']);
            expect(component.moreOpen()).toBe(false);

            for (const init of [{ ctrlKey: true }, { button: 1 }]) {
                const modified = new MouseEvent('click', {
                    bubbles: true,
                    cancelable: true,
                    ...init,
                });
                entry.dispatchEvent(modified);
                expect(modified.defaultPrevented).toBe(false);
            }
            expect(selected).toEqual(['m3u']);
        });

        it('shows « ⋯ » as open on the M3U Sources page, « Comptes » on the accounts one', async () => {
            await renderWith(false, 'm3u');
            const component = fixture.componentInstance;
            expect(component.moreHasActive()).toBe(true);
            expect(more().classList).toContain('is-active');
            expect(tab('accounts').classList).not.toContain('is-active');
            expect(tab('accounts').hasAttribute('aria-current')).toBe(false);
            const entry = panel().querySelector(
                '[data-test-id="rail-more-tab-m3u"]'
            );
            expect(entry?.classList).toContain('is-active');
            expect(entry?.getAttribute('aria-current')).toBe('page');

            fixture.componentRef.setInput('activeTab', 'accounts');
            fixture.detectChanges();
            expect(component.moreHasActive()).toBe(false);
            expect(more().classList).not.toContain('is-active');
            expect(tab('accounts').classList).toContain('is-active');
            expect(tab('accounts').getAttribute('aria-current')).toBe('page');
            expect(
                tab('accounts').querySelector('.bar-pastille')
            ).not.toBeNull();
        });

        it('draws each once, however often « ⋯ » opens or the bar measures itself', async () => {
            await renderWith(false, 'movies');
            for (let round = 0; round < 6; round++) {
                FakeIntersectionObserver.last().report({
                    history: round % 2,
                    favorites: round % 2,
                });
                toggle('open');
                fixture.detectChanges();
                toggle('closed');
                fixture.detectChanges();
                if (round === 3) {
                    // The language changed: the shell hands new tabs over.
                    fixture.componentRef.setInput('tabs', railTabs(false));
                    fixture.detectChanges();
                    await fixture.whenStable();
                }
                expect(
                    element().querySelectorAll(
                        '[data-test-id="bar-tab-accounts"]'
                    )
                ).toHaveLength(1);
                expect(element().querySelectorAll('.rail-pinned')).toHaveLength(
                    1
                );
                expect(
                    panel().querySelectorAll(
                        '[data-test-id="rail-more-tab-m3u"]'
                    )
                ).toHaveLength(1);
            }
        });
    });
});

// The old `.topbar.surVitrine` (styles.css:618-651, barre.md § 1.5).
describe('WorkspaceShellRailComponent — over the showcase, as the old bar', () => {
    const scss = readFileSync(
        resolve(__dirname, 'workspace-shell-rail.component.scss'),
        'utf8'
    );
    const block = (selector: string) => {
        const start = scss.indexOf(`${selector} {`);
        expect(start).toBeGreaterThan(-1);
        let depth = 0;
        for (let i = scss.indexOf('{', start); i < scss.length; i++) {
            if (scss[i] === '{') depth++;
            if (scss[i] === '}' && --depth === 0) {
                return scss.slice(start, i + 1);
            }
        }
        return '';
    };

    it('keeps a veil 60px past its foot, shown over the showcase only', () => {
        const veil = block('    &::before');
        expect(veil).toMatch(/inset: 0 0 -60px 0;/);
        expect(veil).toMatch(/z-index: -1;/);
        expect(veil).toMatch(/opacity: 0;/);
        expect(veil).toMatch(
            /rgba\(6, 6, 10, 0\.72\),\s*rgba\(6, 6, 10, 0\.62\) 60%,\s*transparent/
        );
    });

    it('drops its background and writes in white with a shadow', () => {
        const over = block('    &.is-over-showcase');
        expect(over).toMatch(/background: transparent;/);
        expect(over).toMatch(/backdrop-filter: none;/);
        expect(over).toMatch(/&::before \{\s*opacity: 1;/);
        expect(over).toMatch(
            /\.bar-tab,\s*\.bar-tab:hover,\s*\.bar-tab\.is-active,\s*\.bar-round \{\s*color: #f4f4f8;/
        );
        expect(over).toMatch(
            /text-shadow:\s*0 1px 2px rgba\(0, 0, 0, 0\.8\),\s*0 1px 9px rgba\(0, 0, 0, 0\.6\);/
        );
        expect(over).toMatch(
            /\.bar-brand \{\s*filter: drop-shadow\(0 1px 6px rgba\(0, 0, 0, 0\.55\)\);/
        );
    });

    it('blurs what scrolls under it only where the page does', () => {
        expect(block('    &.is-over-content')).toMatch(
            /backdrop-filter: var\(--app-bar-under-filter, none\);/
        );
        const palettes = readFileSync(
            resolve(
                __dirname,
                '../../../../../../../../../apps/web/src/_theme-palettes.scss'
            ),
            'utf8'
        );
        expect(
            palettes.match(/--app-bar-under-filter: blur\(18px\);/g)
        ).toHaveLength(1);
    });

    // C263 a (Hugo, 1 Dec 2026 at 03:33: the tabs « dans un bloc noir »
    // over the page's coloured background): where nothing scrolls under it,
    // the bar takes the theme's resting background — none in Aurora alone,
    // its own everywhere else; over a page that does, its own.
    it('has no background of its own at rest in Aurora, its own elsewhere', () => {
        expect(block('    &:not(.is-over-content)')).toMatch(
            /background: var\(\s*--app-bar-rest-bg,\s*var\(\s*--app-bar-bg,\s*var\(--app-rail-bg, var\(--mat-sys-surface-container-low\)\)\s*\)\s*\);/
        );
        expect(block('    &.is-over-content')).not.toMatch(/--app-bar-rest-bg/);
        const palettes = readFileSync(
            resolve(
                __dirname,
                '../../../../../../../../../apps/web/src/_theme-palettes.scss'
            ),
            'utf8'
        );
        expect(palettes.match(/--app-bar-rest-bg: [^;]+;/g)).toEqual([
            '--app-bar-rest-bg: transparent;',
        ]);
        // In the Aurora theme, right under its own bar's background.
        expect(palettes).toMatch(
            /--app-bar-bg: color-mix\(in srgb, #0e0e12 90%, transparent\);[^}]*?--app-bar-rest-bg: transparent;/
        );
    });

    // Each theme's ring on the bar, as on all its other focus stops (the
    // keyboard-focus-ring e2e, light and dark); Aurora keeps the old iris.
    it('rings a keyboard focus in the theme’s ring, the old iris in Aurora', () => {
        expect(
            [...scss.matchAll(/&:focus-visible \{\s*outline: ([^;]+);/g)].map(
                ([, outline]) => outline
            )
        ).toEqual([
            '2px solid var(--bar-focus)',
            '3px solid var(--bar-focus)',
            '2px solid var(--bar-focus)',
            '2px solid var(--bar-focus)',
        ]);
        // "Aurora" too: it alone kept the app's lighter ring on the bar.
        expect(block('\n.bar-brand')).toMatch(
            /&:focus-visible \{\s*outline: 2px solid var\(--bar-focus\);\s*outline-offset: 2px;/
        );
        expect(block('.app-rail')).toMatch(
            /--bar-focus: var\(--app-iris-focus-ring, var\(--app-focus-ring, #7c5cff\)\);/
        );

        const palettes = readFileSync(
            resolve(
                __dirname,
                '../../../../../../../../../apps/web/src/_theme-palettes.scss'
            ),
            'utf8'
        );
        const aurora = palettes.slice(
            palettes.indexOf('@mixin aurora('),
            palettes.indexOf('@mixin', palettes.indexOf('@mixin aurora(') + 1)
        );
        expect(palettes.match(/--app-iris-focus-ring:[^;]+;/g)).toEqual([
            '--app-iris-focus-ring: #7c5cff;',
        ]);
        expect(aurora).toContain('--app-iris-focus-ring: #7c5cff;');

        // At 3:1 at least wherever the bar draws it: its ink, the open
        // screen's pill (the iris at 20 % over it), a hovered round.
        const pill = mix('#7c5cff', 20, '#0e0e12');
        expect(pill).toBe('#241e41');
        for (const surface of ['#0e0e12', pill, '#24242e']) {
            expect({
                surface,
                readable: contrast('#7c5cff', surface) >= 3,
            }).toEqual({ surface, readable: true });
        }
    });

    // Its colours are the theme's: Aurora's tokens hold the old bar's own
    // values, so Aurora does not move, and a light theme stays readable
    // (its rounds were #eeeef2 on #eef0f3, 1.01:1, 18 Nov. 2026).
    it('takes the theme’s colours, the old bar’s in Aurora, readable in light', () => {
        const header = readFileSync(
            resolve(
                __dirname,
                '../workspace-shell-header/workspace-shell-header.component.scss'
            ),
            'utf8'
        );
        const over = block('    &.is-over-showcase');
        const bare = (source: string) =>
            source
                .replace(/\/\/[^\n]*/g, '')
                .match(
                    /(?<!, )(#eeeef2|#9494a4|#24242e|#15151c|#1a1a22|#3a3a47|#b9a8ff|#8b8b94|#0e0e12|rgba\(238, 238, 242)/g
                );
        expect(bare(scss.replace(over, ''))).toBeNull();
        expect(bare(header)).toBeNull();
        // On the showcase, dark in every theme, the old white stays.
        expect(over).toMatch(/--bar-text: #eeeef2;/);
        expect(block('.rail-more-panel')).toMatch(
            /--bar-text: var\(--app-heading-color, #eeeef2\);\s*--bar-text-dim: var\(--app-muted-color, #9494a4\);/
        );

        const palettes = readFileSync(
            resolve(
                __dirname,
                '../../../../../../../../../apps/web/src/_theme-palettes.scss'
            ),
            'utf8'
        );
        const mixin = (name: string) => {
            const start = palettes.indexOf(`@mixin ${name}(`);
            return palettes.slice(start, palettes.indexOf('@mixin', start + 1));
        };
        const token = (source: string, name: string) =>
            new RegExp(`--${name}:\\s*(#[0-9a-f]{6});`, 'i').exec(source)?.[1];
        const aurora = mixin('aurora');
        const old: Record<string, string> = {
            'app-heading-color': '#eeeef2',
            'app-muted-color': '#9494a4',
            'app-separator': '#24242e',
            'app-card-hover-bg': '#24242e',
            'app-content-bg': '#15151c',
            'app-widget-bg': '#1a1a22',
            'app-line-strong': '#3a3a47',
            'app-selection-text-color': '#b9a8ff',
            'app-rail-bg': '#0e0e12',
            'app-faint-color': '#8b8b94',
        };
        expect(
            Object.fromEntries(
                Object.keys(old).map((name) => [name, token(aurora, name)])
            )
        ).toEqual(old);
        expect(palettes.match(/--app-faint-color:[^;]+;/g)).toEqual([
            '--app-faint-color: #8b8b94;',
        ]);

        // Light: the screens' names on the bar, a round's icon on its veil.
        const light = mixin('light');
        const bar = token(light, 'app-rail-bg') ?? '';
        const text = token(light, 'app-heading-color') ?? '';
        expect(
            contrast(token(light, 'app-muted-color') ?? '', bar)
        ).toBeGreaterThanOrEqual(4.5);
        expect(contrast(text, mix(text, 19, bar))).toBeGreaterThanOrEqual(4.5);
    });
});

/** WCAG relative luminance of a `#rrggbb` colour. */
function luminance(hex: string): number {
    const [r, g, b] = [1, 3, 5].map((start) => {
        const c = parseInt(hex.slice(start, start + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

/** `top` at `percent`% over an opaque `base`, as color-mix(in srgb) does. */
function mix(top: string, percent: number, base: string): string {
    return `#${[1, 3, 5]
        .map((start) =>
            Math.round(
                (parseInt(top.slice(start, start + 2), 16) * percent +
                    parseInt(base.slice(start, start + 2), 16) *
                        (100 - percent)) /
                    100
            )
                .toString(16)
                .padStart(2, '0')
        )
        .join('')}`;
}
