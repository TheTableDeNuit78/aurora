import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, of } from 'rxjs';
import type { PortalRailLink } from '@iptvnator/portal/shared/util';
import type { WorkspaceBarTab } from '../../services/helpers/workspace-bar-tabs';
import { WorkspaceShellRailComponent } from './workspace-shell-rail.component';

/**
 * 3B-PETITES-CHOSES, the focus after « ⋯ » (seen in the exe by the 5, 29 Nov
 * 2026 at 09:16, `notes/fenetre-5-cases/s2/c196.txt`): once « Plus » closed
 * on one of its entries the focus fell on the body, and the keyboard was
 * lost. It now goes back to the « Plus » button, as Escape does, and never
 * leaves a place it was already given.
 *
 * The browser reports what the bar cannot fit; this fake observer plays the
 * browser (the same as `workspace-shell-rail.top-bar.spec.ts`).
 */
class FakeIntersectionObserver {
    static instances: FakeIntersectionObserver[] = [];
    readonly targets: HTMLElement[] = [];

    constructor(private readonly callback: IntersectionObserverCallback) {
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
        // Nothing to release.
    }

    takeRecords(): IntersectionObserverEntry[] {
        return [];
    }

    /** Reports each observed tab's visible share, by its key. */
    report(ratios: Record<string, number>): void {
        const entries = this.targets
            .filter((target) => (target.dataset['railKey'] ?? '') in ratios)
            .map(
                (target) =>
                    ({
                        target,
                        intersectionRatio:
                            ratios[target.dataset['railKey'] ?? ''],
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
];

/** « Playlists M3U », which « More » always lists (3B-COMPTES-VISIBLE). */
const M3U_ENTRY: WorkspaceBarTab = {
    key: 'm3u',
    label: 'Playlists M3U',
    icon: 'playlist_play',
    path: ['/workspace/sources'],
    moreOnly: true,
};

const MORE_LINKS: PortalRailLink[] = [
    {
        icon: 'live_tv',
        tooltip: 'Chaînes',
        path: ['/workspace', 'xtreams', 'p1', 'live'],
    },
];

describe('WorkspaceShellRailComponent — the focus after « More »', () => {
    let fixture: ComponentFixture<WorkspaceShellRailComponent>;
    let el: HTMLElement;
    let tabSelected: jest.Mock;
    const realObserver = globalThis.IntersectionObserver;

    const panel = (): HTMLElement =>
        el.querySelector('[data-test-id="rail-more-panel"]') as HTMLElement;
    /** Downloads, which the width cannot fit, listed in the panel. */
    const overflowLink = (): HTMLAnchorElement =>
        panel().querySelector(
            'a.rail-more-link[href="/workspace/downloads"]'
        ) as HTMLAnchorElement;
    const pageLink = (): HTMLAnchorElement =>
        panel().querySelector(
            'a.rail-more-link[href="/workspace/xtreams/p1/live"]'
        ) as HTMLAnchorElement;
    const moreButton = (): HTMLButtonElement =>
        el.querySelector('[data-test-id="rail-more"]') as HTMLButtonElement;
    const click = (target: HTMLElement, init: MouseEventInit = {}): void => {
        target.dispatchEvent(
            new MouseEvent('click', {
                bubbles: true,
                cancelable: true,
                button: 0,
                ...init,
            })
        );
    };

    beforeEach(async () => {
        FakeIntersectionObserver.instances = [];
        (globalThis as { IntersectionObserver: unknown }).IntersectionObserver =
            FakeIntersectionObserver;
        await TestBed.configureTestingModule({
            imports: [WorkspaceShellRailComponent],
            providers: [
                provideRouter([{ path: '**', component: EmptyPage }]),
                {
                    // The other bar specs emit `of(null)` on the change
                    // streams: the pipe reads `null.lang` and rxjs throws it
                    // from a timer, which only fires once a test waits a
                    // macrotask (the navigation of test 2). No change here.
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: EMPTY,
                        onTranslationChange: EMPTY,
                        onDefaultLangChange: EMPTY,
                        currentLang: 'fr',
                        defaultLang: 'fr',
                    },
                },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(WorkspaceShellRailComponent);
        fixture.componentRef.setInput('tabs', TABS);
        fixture.componentRef.setInput('activeTab', 'favorites');
        fixture.componentRef.setInput('moreLinks', MORE_LINKS);
        fixture.detectChanges();
        await fixture.whenStable();
        FakeIntersectionObserver.last().report({
            home: 1,
            favorites: 1,
            downloads: 0,
        });
        fixture.detectChanges();
        el = fixture.nativeElement;
        tabSelected = jest.fn();
        fixture.componentInstance.tabSelected.subscribe(tabSelected);
    });

    afterEach(() => {
        (globalThis as { IntersectionObserver: unknown }).IntersectionObserver =
            realObserver;
    });

    it('lists the entries the tests click (the setup itself)', () => {
        expect(overflowLink()).not.toBeNull();
        expect(pageLink()).not.toBeNull();
    });

    it('1. a screen chosen from « More » gives the focus back to « More », and opens that screen once', () => {
        const more = moreButton();
        const link = overflowLink();

        link.focus();
        expect(document.activeElement).toBe(link);
        link.dispatchEvent(
            new MouseEvent('click', {
                bubbles: true,
                cancelable: true,
                button: 0,
            })
        );

        expect(document.activeElement).toBe(more);
        expect(tabSelected).toHaveBeenCalledTimes(1);
        expect(tabSelected).toHaveBeenCalledWith('downloads');
        expect(fixture.componentInstance.moreOpen()).toBe(false);
    });

    it('2. a page link of « More » gives the focus back to « More », and still navigates', async () => {
        const more = moreButton();
        const link = pageLink();

        link.focus();
        click(link);

        expect(document.activeElement).toBe(more);
        await fixture.whenStable();
        expect(TestBed.inject(Router).url).toBe('/workspace/xtreams/p1/live');
        expect(document.activeElement).toBe(more);
    });

    it('3. a ctrl+click on a screen of « More » moves nothing and keeps the browser’s own behaviour', () => {
        const link = overflowLink();
        let keptForTheBrowser: boolean | undefined;
        // Seen once the bar handled it; then cancelled, as jsdom cannot open
        // a new window.
        el.addEventListener('click', (event) => {
            keptForTheBrowser = !event.defaultPrevented;
            event.preventDefault();
        });

        link.focus();
        click(link, { ctrlKey: true });

        expect(document.activeElement).toBe(link);
        expect(tabSelected).not.toHaveBeenCalled();
        expect(keptForTheBrowser).toBe(true);
    });

    // 5-ONGLET-ALLUME-DES-L-APPUI-F3
    it('says which screen the mouse goes down on, the plain left button alone', () => {
        const pressed = jest.fn();
        fixture.componentInstance.tabPressed.subscribe(pressed);
        const home = el.querySelector('[data-rail-key="home"]') as HTMLElement;
        const press = (
            target: HTMLElement,
            init: MouseEventInit = {},
            pointerType = 'mouse'
        ) =>
            target.dispatchEvent(
                Object.assign(
                    new MouseEvent('pointerdown', { bubbles: true, ...init }),
                    { pointerType }
                )
            );

        press(home, { button: 2 });
        press(home, { ctrlKey: true });
        press(home, {}, 'touch');
        expect(pressed).not.toHaveBeenCalled();

        press(home);
        press(overflowLink());
        expect(pressed.mock.calls).toEqual([['home'], ['downloads']]);
        expect(tabSelected).not.toHaveBeenCalled();

        fixture.componentRef.setInput('tabs', [{ ...TABS[0], disabled: true }]);
        fixture.detectChanges();
        press(el.querySelector('[data-rail-key="home"]') as HTMLElement);
        expect(pressed).toHaveBeenCalledTimes(2);
    });

    it('4. never steals a focus already given outside the bar', () => {
        const input = document.createElement('input');
        document.body.appendChild(input);
        try {
            input.focus();
            expect(document.activeElement).toBe(input);

            fixture.componentInstance.closeMore();

            expect(document.activeElement).toBe(input);
        } finally {
            input.remove();
        }
    });

    it('gives a focus already lost on the body back to « More »', () => {
        const more = moreButton();
        (document.activeElement as HTMLElement | null)?.blur();
        expect(document.activeElement).toBe(document.body);

        fixture.componentInstance.closeMore();

        expect(document.activeElement).toBe(more);
    });

    it('leaves the native closes alone (Escape, a click elsewhere)', () => {
        (document.activeElement as HTMLElement | null)?.blur();
        const toggle = new Event('toggle');
        Object.defineProperty(toggle, 'newState', { value: 'closed' });

        panel().dispatchEvent(toggle);

        expect(document.activeElement).toBe(document.body);
        expect(fixture.componentInstance.moreOpen()).toBe(false);
    });

    it('gives the same result ten times in a row', () => {
        const more = moreButton();

        for (let round = 1; round <= 10; round++) {
            const link = overflowLink();
            link.focus();
            click(link);
            expect(document.activeElement).toBe(more);
            expect(tabSelected).toHaveBeenCalledTimes(round);
        }
    });

    // 3B-COMPTES-VISIBLE: « Playlists M3U » lives under « ⋯ » (Hugo, 3 Dec
    // 2026 at 11:47) and closes it as every screen there does.
    it('« Playlists M3U » chosen from « More » gives the focus back to « More », and opens once', () => {
        fixture.componentRef.setInput('tabs', [...TABS, M3U_ENTRY]);
        fixture.detectChanges();
        const more = moreButton();
        const m3u = (): HTMLAnchorElement =>
            panel().querySelector(
                'a.rail-more-link[data-test-id="rail-more-tab-m3u"]'
            ) as HTMLAnchorElement;

        for (let round = 1; round <= 3; round++) {
            m3u().focus();
            expect(document.activeElement).toBe(m3u());
            click(m3u());
            expect(document.activeElement).toBe(more);
            expect(tabSelected).toHaveBeenCalledTimes(round);
            expect(tabSelected).toHaveBeenLastCalledWith('m3u');
            expect(fixture.componentInstance.moreOpen()).toBe(false);
        }
    });

    // 3R-E2E-BARRE-ECHAP-CHARGE (4 Dec 2026): under load, Escape came before
    // the panel's `toggle` turned the button's tooltip off, and the tooltip,
    // still shown, ate it on the body (the CDK overlay's keydown) — « ⋯ »
    // stayed open. The bar now closes it from the window, before anyone.
    describe('Escape on an open « ⋯ »', () => {
        /** Opens the panel as the browser reports it; its hide is watched. */
        const open = (): jest.Mock => {
            const hide = jest.fn();
            (panel() as HTMLElement & { hidePopover: () => void }).hidePopover =
                hide;
            const toggle = new Event('toggle');
            Object.defineProperty(toggle, 'newState', { value: 'open' });
            panel().dispatchEvent(toggle);
            return hide;
        };
        const press = (key: string, init: KeyboardEventInit = {}): void => {
            document.body.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key,
                    bubbles: true,
                    cancelable: true,
                    ...init,
                })
            );
        };
        /** What the shown tooltip does with Escape (preventDefault + stop). */
        const eatKey = (event: Event): void => {
            event.preventDefault();
            event.stopPropagation();
        };

        it('closes it even when the body eats the key, and the focus goes back to « More »', () => {
            const hide = open();
            (document.activeElement as HTMLElement | null)?.blur();
            document.body.addEventListener('keydown', eatKey);
            try {
                press('Escape');
            } finally {
                document.body.removeEventListener('keydown', eatKey);
            }

            expect(hide).toHaveBeenCalledTimes(1);
            expect(fixture.componentInstance.moreOpen()).toBe(false);
            expect(document.activeElement).toBe(moreButton());
        });

        it('leaves a closed « ⋯ », another key and a modified Escape alone', () => {
            const hide = jest.fn();
            (panel() as HTMLElement & { hidePopover: () => void }).hidePopover =
                hide;
            press('Escape');
            expect(hide).not.toHaveBeenCalled();

            open();
            press('Enter');
            press('Escape', { shiftKey: true });
            press('Escape', { ctrlKey: true });
            expect(hide).not.toHaveBeenCalled();
            expect(fixture.componentInstance.moreOpen()).toBe(true);
        });

        it('gives the same result three times in a row', () => {
            for (let round = 1; round <= 3; round++) {
                const hide = open();
                press('Escape');
                expect(hide).toHaveBeenCalledTimes(1);
                expect(fixture.componentInstance.moreOpen()).toBe(false);
            }
        });

        it('stops listening once the bar is gone', () => {
            const hide = open();
            fixture.destroy();
            press('Escape');
            expect(hide).not.toHaveBeenCalled();
        });
    });

    // 4-23 (the old Aurora's D602, `lienVise`): ↓ on an open « ⋯ » goes to
    // its first entry, then ↓ ↑ Home End move through it without leaving
    // it.
    describe('the arrows in an open « ⋯ » (4-23)', () => {
        /** The panel opens or closes as the browser reports it. */
        const setOpen = (state: 'open' | 'closed'): void => {
            const toggle = new Event('toggle');
            Object.defineProperty(toggle, 'newState', { value: state });
            panel().dispatchEvent(toggle);
        };
        /** The key on whatever has the focus, as the browser sends it. */
        const press = (
            key: string,
            init: KeyboardEventInit = {}
        ): KeyboardEvent => {
            const event = new KeyboardEvent('keydown', {
                key,
                bubbles: true,
                cancelable: true,
                ...init,
            });
            (document.activeElement ?? document.body).dispatchEvent(event);
            return event;
        };

        it('goes from « ⋯ » to its first screen, then through every entry without leaving it', () => {
            setOpen('open');
            moreButton().focus();
            const steps: [string, () => HTMLElement][] = [
                ['ArrowDown', overflowLink],
                ['ArrowDown', pageLink],
                ['ArrowDown', pageLink],
                ['ArrowUp', overflowLink],
                ['ArrowUp', overflowLink],
                ['End', pageLink],
                ['Home', overflowLink],
            ];
            for (const [key, expected] of steps) {
                // Used: neither the page nor a player's volume moves.
                expect(press(key).defaultPrevented).toBe(true);
                expect(document.activeElement).toBe(expected());
            }
            expect(tabSelected).not.toHaveBeenCalled();
            expect(fixture.componentInstance.moreOpen()).toBe(true);
        });

        it('skips a greyed screen, as Tab does', () => {
            fixture.componentRef.setInput(
                'tabs',
                TABS.map((tab) =>
                    tab.key === 'downloads' ? { ...tab, disabled: true } : tab
                )
            );
            fixture.detectChanges();
            FakeIntersectionObserver.last().report({
                home: 1,
                favorites: 1,
                downloads: 0,
            });
            fixture.detectChanges();
            const greyed = panel().querySelector(
                '[data-test-id="rail-more-tab-downloads"]'
            );
            expect(greyed).not.toBeNull();
            expect(greyed?.hasAttribute('href')).toBe(false);

            setOpen('open');
            moreButton().focus();
            press('ArrowDown');
            expect(document.activeElement).toBe(pageLink());
            press('Home');
            expect(document.activeElement).toBe(pageLink());
        });

        it('leaves every key alone while « ⋯ » is closed, and a modified or other key', () => {
            moreButton().focus();
            expect(press('ArrowDown').defaultPrevented).toBe(false);
            expect(document.activeElement).toBe(moreButton());

            setOpen('open');
            expect(
                press('ArrowDown', { shiftKey: true }).defaultPrevented
            ).toBe(false);
            expect(press('ArrowDown', { altKey: true }).defaultPrevented).toBe(
                false
            );
            expect(press('ArrowUp').defaultPrevented).toBe(false);
            expect(press('Tab').defaultPrevented).toBe(false);
            expect(document.activeElement).toBe(moreButton());

            setOpen('closed');
            overflowLink().focus();
            expect(press('ArrowDown').defaultPrevented).toBe(false);
            expect(document.activeElement).toBe(overflowLink());
        });

        it('gives the same result three times in a row', () => {
            for (let round = 1; round <= 3; round++) {
                setOpen('open');
                moreButton().focus();
                press('ArrowDown');
                expect(document.activeElement).toBe(overflowLink());
                press('End');
                expect(document.activeElement).toBe(pageLink());
                setOpen('closed');
            }
        });
    });
});
