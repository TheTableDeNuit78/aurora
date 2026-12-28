import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { NEVER, of } from 'rxjs';
import type {
    WorkspaceBarTab,
    WorkspaceBarTabKey,
} from '../../services/helpers/workspace-bar-tabs';
import {
    TOUCH_PHONE_MEDIA,
    touchPhone,
} from '../../services/helpers/touch-phone';
import { WorkspaceShellBottomBarComponent } from './workspace-shell-bottom-bar.component';

// The phone's bottom bar (M0; Hugo, 1 Dec 2026: « j'ai pas un onglet film ou
// série sur mon téléphone »): Accueil, Direct, Films, Séries, at the thumb.

/** A whole MediaQueryList, as the browser's: `matches` flips on a turn. */
class FakeMediaQueryList extends EventTarget implements MediaQueryList {
    onchange: MediaQueryList['onchange'] = null;

    constructor(
        readonly media: string,
        public matches: boolean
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

const tab = (
    key: WorkspaceBarTabKey,
    label: string,
    path: string[],
    disabled?: boolean
): WorkspaceBarTab => ({ key, label, icon: key, path, disabled });

/** The top bar's order: Accueil, Films, Séries, Direct, then the others. */
const TOP_TABS: WorkspaceBarTab[] = [
    tab('home', 'HOME', ['/workspace/dashboard']),
    tab('movies', 'MOVIES', ['/workspace', 'xtreams', 'p1', 'vod']),
    tab('series', 'SERIES', ['/workspace', 'xtreams', 'p1', 'series']),
    tab('live', 'LIVE', ['/workspace', 'xtreams', 'p1', 'live']),
    tab('favorites', 'FAVORITES', ['/workspace/global-favorites']),
    tab('history', 'HISTORY', ['/workspace/global-recent']),
    tab('accounts', 'ACCOUNTS', ['/workspace/sources']),
];

describe('WorkspaceShellBottomBarComponent', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
    let phoneQuery: FakeMediaQueryList;

    /** The device: a phone held upright answers the bar's query. */
    function onDevice(phone: boolean): void {
        phoneQuery = new FakeMediaQueryList(TOUCH_PHONE_MEDIA, phone);
        const matchMedia = (query: string): MediaQueryList =>
            query === TOUCH_PHONE_MEDIA
                ? phoneQuery
                : new FakeMediaQueryList(query, false);
        Object.defineProperty(globalThis, 'matchMedia', {
            configurable: true,
            writable: true,
            value: matchMedia,
        });
    }

    function render(
        tabs: WorkspaceBarTab[],
        activeTab: WorkspaceBarTabKey | null = null
    ): ComponentFixture<WorkspaceShellBottomBarComponent> {
        const fixture = TestBed.createComponent(
            WorkspaceShellBottomBarComponent
        );
        fixture.componentRef.setInput('tabs', tabs);
        fixture.componentRef.setInput('activeTab', activeTab);
        fixture.detectChanges();
        return fixture;
    }

    /** Clicks a tab; says whether the tab kept its link from navigating. */
    function click(
        host: HTMLElement,
        key: WorkspaceBarTabKey,
        init: MouseEventInit = {}
    ): boolean {
        let prevented = false;
        // After the tab's own handler; jsdom then does not navigate.
        host.addEventListener(
            'click',
            (event) => {
                prevented = event.defaultPrevented;
                event.preventDefault();
            },
            { once: true }
        );
        host.querySelector(`[data-test-id="bottom-tab-${key}"]`)?.dispatchEvent(
            new MouseEvent('click', {
                bubbles: true,
                cancelable: true,
                button: 0,
                ...init,
            })
        );
        return prevented;
    }

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [WorkspaceShellBottomBarComponent],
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
    });

    afterEach(() => {
        if (original) {
            Object.defineProperty(globalThis, 'matchMedia', original);
        } else {
            Reflect.deleteProperty(globalThis, 'matchMedia');
        }
    });

    it("lays the four screens out in the phone mockup's order", () => {
        onDevice(true);
        const host: HTMLElement = render(TOP_TABS).nativeElement;

        const links = [
            ...host.querySelectorAll<HTMLAnchorElement>('a.bottom-tab'),
        ];
        expect(links.map((a) => a.textContent?.trim())).toEqual([
            'HOME',
            'LIVE',
            'MOVIES',
            'SERIES',
        ]);
        expect(links.map((a) => a.dataset['testId'])).toEqual([
            'bottom-tab-home',
            'bottom-tab-live',
            'bottom-tab-movies',
            'bottom-tab-series',
        ]);
        expect(
            host.querySelector('nav.bottom-bar')?.getAttribute('aria-label')
        ).toBe('WORKSPACE.SHELL.BAR.NAV_LABEL');
    });

    it('draws nothing off the phone', () => {
        onDevice(false);
        const host: HTMLElement = render(TOP_TABS, 'movies').nativeElement;

        expect(host.querySelector('nav.bottom-bar')).toBeNull();
    });

    it("lights the open screen's tab alone", () => {
        onDevice(true);
        const host: HTMLElement = render(TOP_TABS, 'movies').nativeElement;

        expect(
            host
                .querySelector('[data-test-id="bottom-tab-movies"]')
                ?.getAttribute('aria-current')
        ).toBe('page');
        expect(host.querySelectorAll('a.bottom-tab.is-active')).toHaveLength(1);
        expect(
            host.querySelectorAll('a.bottom-tab[aria-current]')
        ).toHaveLength(1);
    });

    // 5-ONGLET-S-ALLUME-AU-CLIC-F1
    it('lights the tab just touched alone, before its page is there', () => {
        onDevice(true);
        const fixture = render(TOP_TABS, 'movies');
        const host: HTMLElement = fixture.nativeElement;
        const keys = (selector: string) =>
            [...host.querySelectorAll<HTMLElement>(selector)].map(
                (link) => link.dataset['testId']
            );
        fixture.componentRef.setInput('openingTab', 'series');
        fixture.detectChanges();
        expect(keys('a.is-active')).toEqual(['bottom-tab-series']);
        expect(keys('a[aria-current]')).toEqual(['bottom-tab-movies']);
    });

    it("opens a screen on a tap, as the top bar's tab does", () => {
        onDevice(true);
        const fixture = render(TOP_TABS, 'home');
        const host: HTMLElement = fixture.nativeElement;
        const emit = jest.spyOn(fixture.componentInstance.tabSelected, 'emit');

        expect(
            host
                .querySelector('[data-test-id="bottom-tab-live"]')
                ?.getAttribute('href')
        ).toBe('/workspace/xtreams/p1/live');
        expect(click(host, 'live')).toBe(true);
        expect(emit).toHaveBeenCalledTimes(1);
        expect(emit).toHaveBeenCalledWith('live');

        // A modified click keeps the browser's own behaviour on the link.
        expect(click(host, 'movies', { ctrlKey: true })).toBe(false);
        expect(emit).toHaveBeenCalledTimes(1);
    });

    it('greys the tabs without an account: no link, nothing opened', () => {
        onDevice(true);
        const greyed = TOP_TABS.slice(0, 4).map((top) =>
            tab(top.key, top.label, [], true)
        );
        const fixture = render(greyed, 'home');
        const host: HTMLElement = fixture.nativeElement;
        const emit = jest.spyOn(fixture.componentInstance.tabSelected, 'emit');

        const links = [
            ...host.querySelectorAll<HTMLAnchorElement>('a.bottom-tab'),
        ];
        expect(links).toHaveLength(4);
        for (const link of links) {
            expect(link.getAttribute('href')).toBeNull();
            expect(link.getAttribute('aria-disabled')).toBe('true');
            expect(link.getAttribute('aria-current')).toBeNull();
            expect(link.classList).toContain('is-disabled');
        }
        expect(click(host, 'home')).toBe(true);
        expect(emit).not.toHaveBeenCalled();
    });

    it('keeps two columns for an M3U account, which has no Films nor Séries', () => {
        onDevice(true);
        const m3u = TOP_TABS.filter(
            (top) => top.key !== 'movies' && top.key !== 'series'
        );
        const host: HTMLElement = render(m3u, 'live').nativeElement;

        expect(
            [...host.querySelectorAll<HTMLAnchorElement>('a.bottom-tab')].map(
                (a) => a.dataset['testId']
            )
        ).toEqual(['bottom-tab-home', 'bottom-tab-live']);
        expect(
            host
                .querySelector<HTMLElement>('nav.bottom-bar')
                ?.style.getPropertyValue('--bottom-tabs')
        ).toBe('2');
    });

    it('follows the phone turning, and stops listening once destroyed', () => {
        onDevice(true);
        const added = jest.spyOn(phoneQuery, 'addEventListener');
        const fixture = render(TOP_TABS, 'home');
        const host: HTMLElement = fixture.nativeElement;
        const removed = jest.spyOn(phoneQuery, 'removeEventListener');
        const turn = (upright: boolean) => {
            phoneQuery.matches = upright;
            phoneQuery.dispatchEvent(new Event('change'));
            fixture.detectChanges();
        };

        turn(false);
        expect(host.querySelector('nav.bottom-bar')).toBeNull();
        turn(true);
        expect(host.querySelectorAll('a.bottom-tab')).toHaveLength(4);

        expect(removed).not.toHaveBeenCalled();
        fixture.destroy();
        expect(added).toHaveBeenCalledTimes(1);
        expect(added.mock.calls[0][0]).toBe('change');
        expect(removed).toHaveBeenCalledTimes(1);
        expect(removed.mock.calls[0]).toEqual(added.mock.calls[0]);
    });

    it('touchPhone() answers false where there is no matchMedia', () => {
        Reflect.deleteProperty(globalThis, 'matchMedia');

        const phone = TestBed.runInInjectionContext(() => touchPhone());

        expect(phone()).toBe(false);
    });
});
