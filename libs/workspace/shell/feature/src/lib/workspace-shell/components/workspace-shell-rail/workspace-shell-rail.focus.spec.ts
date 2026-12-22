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
];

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
    const shortcutsButton = (): HTMLButtonElement =>
        panel().querySelector('button.rail-more-link') as HTMLButtonElement;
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
        expect(shortcutsButton()).not.toBeNull();
    });

    it('1. a screen chosen from « More » gives the focus back to « More », and opens that screen once', () => {
        const more = el.querySelector<HTMLButtonElement>(
            '[data-test-id="rail-more"]'
        )!;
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
        const more = el.querySelector<HTMLButtonElement>(
            '[data-test-id="rail-more"]'
        )!;
        const link = pageLink();

        link.focus();
        click(link);

        expect(document.activeElement).toBe(more);
        await fixture.whenStable();
        expect(TestBed.inject(Router).url).toBe('/workspace/xtreams/p1/live');
        expect(document.activeElement).toBe(more);
    });

    it('3. the keyboard list opens with the focus already on « More », where the dialog will give it back', () => {
        const more = el.querySelector<HTMLButtonElement>(
            '[data-test-id="rail-more"]'
        )!;
        let focusAtEmit: Element | null = null;
        const shortcuts = jest.fn(() => {
            focusAtEmit = document.activeElement;
        });
        fixture.componentInstance.shortcutsRequested.subscribe(shortcuts);
        const button = shortcutsButton();

        button.focus();
        click(button);

        expect(shortcuts).toHaveBeenCalledTimes(1);
        expect(focusAtEmit).toBe(more);
    });

    it('4. a ctrl+click on a screen of « More » moves nothing and keeps the browser’s own behaviour', () => {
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

    it('5. never steals a focus already given outside the bar', () => {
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
});
