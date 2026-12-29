import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import {
    DetailActionsTemplateDirective,
    DetailCreditsTemplateDirective,
    DetailMetaTemplateDirective,
    DetailTagsTemplateDirective,
    DetailTitleSuffixTemplateDirective,
} from './detail-template.directives';
import { PortalDetailShellComponent } from './portal-detail-shell.component';

@Component({
    standalone: true,
    imports: [
        PortalDetailShellComponent,
        DetailTagsTemplateDirective,
        DetailCreditsTemplateDirective,
        DetailMetaTemplateDirective,
        DetailActionsTemplateDirective,
        DetailTitleSuffixTemplateDirective,
    ],
    template: `
        <app-portal-detail-shell
            [title]="'Show Title'"
            [description]="'Show description'"
            [posterUrl]="'poster.jpg'"
            [backLabel]="'Return to downloads'"
            [backAvailable]="backAvailable()"
            [playbackActive]="playbackActive()"
            (backClicked)="backRequests = backRequests + 1"
            (closePlayerRequested)="closePlayer()"
        >
            <ng-template appDetailTitleSuffix>
                <span class="details__year">(2026)</span>
            </ng-template>
            <ng-template appDetailTags>
                <span class="details__tag">2026</span>
            </ng-template>
            <ng-template appDetailCredits>
                <p class="credits-line">Directed by Ari Vale</p>
            </ng-template>
            <ng-template appDetailMeta>
                <div class="details__meta-item">Cast entry</div>
            </ng-template>
            <ng-template appDetailActions>
                <button class="play-btn">Play</button>
            </ng-template>
            @if (playbackActive()) {
                <div detail-player class="fake-player">player</div>
            }
            <div detail-episodes class="fake-episodes">episodes</div>
            <div detail-extras class="fake-extras">extras</div>
        </app-portal-detail-shell>
    `,
})
class HostComponent {
    readonly playbackActive = signal(false);
    readonly backAvailable = signal(true);
    closeRequests = 0;
    backRequests = 0;

    closePlayer(): void {
        this.closeRequests++;
        this.playbackActive.set(false);
    }
}

describe('PortalDetailShellComponent', () => {
    let fixture: ComponentFixture<HostComponent>;
    let host: HostComponent;

    const query = (selector: string): HTMLElement | null =>
        (fixture.nativeElement as HTMLElement).querySelector(selector);

    const requiredQuery = (selector: string): HTMLElement => {
        const element = query(selector);
        if (!element) throw new Error(`Missing element: ${selector}`);
        return element;
    };

    const backTarget = () =>
        TestBed.inject(WorkspaceBackNavigationService).target();

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [HostComponent, TranslateModule.forRoot()],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            BACK: 'Go back',
            PORTALS: { CLOSE_PLAYER: 'Close player' },
        });
        translate.use('en');

        fixture = TestBed.createComponent(HostComponent);
        host = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('makes the scroll owner a named keyboard region and focuses it once', async () => {
        await fixture.whenStable();
        const shell = requiredQuery('app-portal-detail-shell');
        expect(shell.tabIndex).toBe(0);
        expect(shell.getAttribute('aria-label')).toBe('Show Title');
        expect(document.activeElement).toBe(shell);
        const play = requiredQuery('.play-btn');
        play.focus();
        host.playbackActive.set(true);
        fixture.detectChanges();
        await fixture.whenStable();
        expect(document.activeElement).not.toBe(shell);
    });

    it('keeps a pointer-focused shell ringless after later keypresses (#2170)', () => {
        const shell = requiredQuery('app-portal-detail-shell');
        let focusVisible = false;
        jest.spyOn(shell, 'matches').mockImplementation((selector: string) =>
            selector === ':focus-visible' ? focusVisible : false
        );
        shell.blur();
        // Mouse focus: Chromium does not match :focus-visible yet.
        shell.dispatchEvent(new FocusEvent('focus'));
        fixture.detectChanges();
        expect(shell.classList).toContain('shell-host--pointer-focus');
        // Keyboard focus (Tab) keeps the ring.
        focusVisible = true;
        shell.dispatchEvent(new FocusEvent('focus'));
        fixture.detectChanges();
        expect(shell.classList).not.toContain('shell-host--pointer-focus');
    });

    // DEFAUT-TEL-FICHE-LISERE-VIOLET: on a phone, a page reloaded on its sheet
    // drew the ring around it until the first touch, and kept it when that
    // touch came while the sheet still waited for its data.
    it.each([
        { opened: 'by a page load, nothing touched', input: null, ring: false },
        {
            opened: 'by a page load, touched while it waited',
            input: new Event('touchstart'),
            ring: false,
        },
        {
            opened: 'by a key',
            input: new KeyboardEvent('keydown', { key: 'Enter' }),
            ring: true,
        },
    ])('rings a sheet opened $opened: $ring', async ({ input, ring }) => {
        fixture.destroy();
        const matches = Element.prototype.matches;
        const spy = jest
            .spyOn(Element.prototype, 'matches')
            .mockImplementation(function (this: Element, selector: string) {
                return selector === ':focus-visible'
                    ? this === document.activeElement
                    : matches.call(this, selector);
            });
        if (input) document.dispatchEvent(input);
        try {
            fixture = TestBed.createComponent(HostComponent);
            fixture.detectChanges();
            await fixture.whenStable();
            const shell = requiredQuery('app-portal-detail-shell');
            expect(document.activeElement).toBe(shell);
            expect(shell.classList.contains('shell-host--pointer-focus')).toBe(
                !ring
            );
        } finally {
            spy.mockRestore();
        }
    });

    it('switches an already keyboard-focused shell to pointer focus on a primary press', () => {
        const shell = requiredQuery('app-portal-detail-shell');
        jest.spyOn(shell, 'matches').mockImplementation(
            (selector) => selector === ':focus-visible'
        );
        const pressPointer = (button: number) => {
            shell.dispatchEvent(new MouseEvent('pointerdown', { button }));
            fixture.detectChanges();
        };
        // Tab lands on it (the page load's own focus draws no ring).
        shell.dispatchEvent(new FocusEvent('focus'));

        requiredQuery('.play-btn').focus();
        pressPointer(0);
        expect(shell.classList).not.toContain('shell-host--pointer-focus');

        shell.focus();
        pressPointer(2);
        expect(shell.classList).not.toContain('shell-host--pointer-focus');

        pressPointer(0);
        expect(document.activeElement).toBe(shell);
        expect(shell.classList).toContain('shell-host--pointer-focus');
    });

    it('keeps the pointer verdict when the window loses and regains focus', () => {
        const shell = requiredQuery('app-portal-detail-shell');
        let focusVisible = false;
        jest.spyOn(shell, 'matches').mockImplementation((selector: string) =>
            selector === ':focus-visible' ? focusVisible : false
        );
        shell.focus();
        shell.dispatchEvent(new FocusEvent('focus'));
        fixture.detectChanges();
        expect(shell.classList).toContain('shell-host--pointer-focus');
        // Window blur: the shell stays the document's active element, and
        // the key pressed before it has promoted the focus to :focus-visible.
        expect(document.activeElement).toBe(shell);
        shell.dispatchEvent(new FocusEvent('blur'));
        focusVisible = true;
        shell.dispatchEvent(new FocusEvent('focus'));
        fixture.detectChanges();
        expect(shell.classList).toContain('shell-host--pointer-focus');
    });

    it('keeps native scrolling on the shell without forwarding keys to the player', () => {
        const shell = requiredQuery('app-portal-detail-shell');
        const globalKey = jest.fn();
        document.addEventListener('keydown', globalKey);
        try {
            const event = new KeyboardEvent('keydown', {
                key: 'ArrowDown',
                bubbles: true,
                cancelable: true,
            });
            shell.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(false);
            expect(globalKey).not.toHaveBeenCalled();
            requiredQuery('.play-btn').dispatchEvent(
                new KeyboardEvent('keydown', { key: ' ', bubbles: true })
            );
            expect(globalKey).toHaveBeenCalledTimes(1);
        } finally {
            document.removeEventListener('keydown', globalKey);
        }
    });

    it('renders hero with stamped tags/meta/actions in browse state', () => {
        expect(query('.shell__hero--collapsed')).toBeNull();
        expect(query('app-content-hero')).toBeTruthy();
        expect(query('.details__tags .details__tag')?.textContent).toContain(
            '2026'
        );
        expect(query('.details__meta .details__meta-item')).toBeTruthy();
        expect(query('.action-buttons .play-btn')).toBeTruthy();
        expect(query('app-content-about')).toBeNull();
        // The header renders Back; the page itself keeps no arrow.
        expect(query('button[aria-label="Return to downloads"]')).toBeNull();
        expect(backTarget()?.label()).toBe('Return to downloads');
    });

    it.each([{ isLoading: true }, { errorMessage: 'Unavailable' }])(
        'keeps the generic Back available in loading/error states',
        (state) => {
            fixture.destroy();
            const shellFixture = TestBed.createComponent(
                PortalDetailShellComponent
            );
            for (const [key, value] of Object.entries(state))
                shellFixture.componentRef.setInput(key, value);
            shellFixture.detectChanges();
            // No host label: the header falls back to the translated "Back".
            expect(backTarget()?.label()).toBeNull();
            const back = jest.fn();
            shellFixture.componentInstance.backClicked.subscribe(back);
            backTarget()?.run();
            expect(back).toHaveBeenCalledTimes(1);
            shellFixture.destroy();
            expect(backTarget()).toBeNull();
        }
    );

    // The old Aurora's « Title (2026) » (notes/ecrans-ancien/fiche-film.md
    // § 1): the year on the title's line in both states, beside the heading,
    // whose name stays the title alone (e2e helpers find a sheet by it).
    it('stamps the title suffix beside the heading in both states', () => {
        const line = requiredQuery('app-content-hero .details__heading');
        expect(line.textContent?.replace(/\s+/g, ' ').trim()).toBe(
            'Show Title (2026)'
        );
        expect(line.querySelector('h1')?.textContent?.trim()).toBe(
            'Show Title'
        );
        expect(line.querySelector('h1 .details__year')).toBeNull();
        expect(line.querySelector('.details__year')?.textContent).toBe(
            '(2026)'
        );

        host.playbackActive.set(true);
        fixture.detectChanges();
        const about = requiredQuery('app-content-about .about__title-line');
        expect(about.textContent?.replace(/\s+/g, ' ').trim()).toBe(
            'Show Title (2026)'
        );
        expect(about.querySelector('h4')?.textContent?.trim()).toBe(
            'Show Title'
        );
    });

    // The old sheet's « Réalisation : » / « Avec : » lines sit under the
    // summary, before the buttons (fiche-film.md:372-373); the host's other
    // meta (a download's file size, Kinopoisk) stays after them.
    it('stamps the credits under the description, before the actions, in both states', () => {
        const follows = (a: Element, b: Element) =>
            !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
        const credits = requiredQuery(
            'app-content-hero .details__credits .credits-line'
        );
        expect(credits.textContent).toBe('Directed by Ari Vale');
        expect(follows(requiredQuery('.details__description'), credits)).toBe(
            true
        );
        expect(follows(credits, requiredQuery('.action-buttons'))).toBe(true);
        expect(query('.details__meta .credits-line')).toBeNull();

        host.playbackActive.set(true);
        fixture.detectChanges();
        const about = requiredQuery('app-content-about');
        const aboutCredits = about.querySelector('.credits-line');
        expect(aboutCredits?.textContent).toBe('Directed by Ari Vale');
        expect(
            follows(
                about.querySelector('.about__description') as Element,
                aboutCredits as Element
            )
        ).toBe(true);
        expect(
            follows(
                aboutCredits as Element,
                about.querySelector('.details__meta-item') as Element
            )
        ).toBe(true);
    });

    it('collapses hero and shows About with re-stamped templates in watch state', () => {
        host.playbackActive.set(true);
        fixture.detectChanges();

        expect(query('.shell__hero--collapsed')).toBeTruthy();
        const about = query('app-content-about');
        expect(about).toBeTruthy();
        expect(about?.querySelector('.details__tag')?.textContent).toContain(
            '2026'
        );
        expect(about?.querySelector('.details__meta-item')).toBeTruthy();
        // Actions are intentionally NOT repeated in About
        expect(about?.querySelector('.play-btn')).toBeNull();
        expect(about?.textContent).toContain('Show description');
    });

    it('keeps the player slot outside any shell conditional', () => {
        host.playbackActive.set(true);
        fixture.detectChanges();
        const player = query('.fake-player');
        expect(player).toBeTruthy();

        // Toggling unrelated shell state must not recreate the projected node
        host.playbackActive.set(false);
        fixture.detectChanges();
        // player disappears only because the HOST @if removed it
        expect(query('.fake-player')).toBeNull();
    });

    it('unwinds one level per Escape and consumes handled events', () => {
        const escape = () =>
            requiredQuery('app-portal-detail-shell').dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'Escape',
                    bubbles: true,
                    cancelable: true,
                })
            );
        host.playbackActive.set(true);
        fixture.detectChanges();
        expect(escape()).toBe(false);
        expect(host.closeRequests).toBe(1);
        expect(host.backRequests).toBe(0);
        fixture.detectChanges();
        expect(escape()).toBe(false);
        expect(host.backRequests).toBe(1);
    });

    it.each([false, true])(
        'handles descendant Escape before body tooltip dispatch, once (watch=%s)',
        (watch) => {
            host.playbackActive.set(watch);
            fixture.detectChanges();
            const consumeTooltipKey = (event: KeyboardEvent) => {
                if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                }
            };
            document.body.addEventListener('keydown', consumeTooltipKey);
            try {
                requiredQuery(
                    watch ? '.fake-player' : '.play-btn'
                ).dispatchEvent(
                    new KeyboardEvent('keydown', {
                        key: 'Escape',
                        bubbles: true,
                        cancelable: true,
                    })
                );
                expect(host.closeRequests).toBe(watch ? 1 : 0);
                expect(host.backRequests).toBe(watch ? 0 : 1);
            } finally {
                document.body.removeEventListener('keydown', consumeTooltipKey);
            }
        }
    );

    it('retains the priority of a descendant that already handled Escape', () => {
        const play = requiredQuery('.play-btn');
        play.addEventListener('keydown', (event) => event.preventDefault());
        play.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                bubbles: true,
                cancelable: true,
            })
        );
        expect(host.backRequests).toBe(0);
    });

    it('closes playback once when Escape comes from outside the shell', () => {
        host.playbackActive.set(true);
        fixture.detectChanges();
        document.body.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                bubbles: true,
                cancelable: true,
            })
        );
        expect(host.closeRequests).toBe(1);
        expect(host.backRequests).toBe(0);
    });

    it('ignores Escape when the event was already handled', () => {
        host.playbackActive.set(true);
        fixture.detectChanges();

        const event = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
        });
        event.preventDefault();
        document.dispatchEvent(event);
        expect(host.closeRequests).toBe(0);
    });

    it('offers one Back to the header that steps back one level, as Escape', () => {
        const target = backTarget();
        expect(target?.label()).toBe('Return to downloads');
        expect(target?.escapeShortcut()).toBe(true);
        target?.run();
        expect(host.backRequests).toBe(1);
        host.playbackActive.set(true);
        fixture.detectChanges();
        expect(backTarget()).toBe(target);
        // Hugo, 28 Nov 2026 (S2-3b): "précédent" goes playback → the sheet →
        // the list. In watch, Back (the header, the mouse, Alt+←) closes the
        // player and keeps the page, exactly as Escape, so the hint stays.
        expect(target?.escapeShortcut()).toBe(true);
        target?.run();
        expect(host.closeRequests).toBe(1);
        expect(host.backRequests).toBe(1);
        fixture.detectChanges();
        expect(backTarget()).toBe(target);
        target?.run();
        expect(host.closeRequests).toBe(1);
        expect(host.backRequests).toBe(2);
    });

    it('releases the header Back when the page goes away', () => {
        expect(backTarget()).not.toBeNull();
        fixture.destroy();
        expect(backTarget()).toBeNull();
    });

    // The ring: DEFAUT-FICHE-LISERE-APRES-ECHAP-F6.
    it('keeps focus on the page after Escape closes the player, without its ring', async () => {
        host.playbackActive.set(true);
        fixture.detectChanges();
        const shell = requiredQuery('app-portal-detail-shell');
        // After a key, Chromium shows any focus given by code as the keyboard's.
        jest.spyOn(shell, 'matches').mockImplementation(
            (selector: string) => selector === ':focus-visible'
        );
        const player = requiredQuery('.fake-player');
        player.tabIndex = 0;
        player.focus();
        player.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                bubbles: true,
                cancelable: true,
            })
        );
        fixture.detectChanges();
        await fixture.whenStable();
        expect(host.closeRequests).toBe(1);
        expect(host.backRequests).toBe(0);
        expect(document.activeElement).toBe(shell);
        expect(shell.classList).toContain('shell-host--pointer-focus');
    });

    it('has no dead-end browse action for a host without back navigation', () => {
        host.backAvailable.set(false);
        fixture.detectChanges();
        expect(backTarget()).toBeNull();
        requiredQuery('app-portal-detail-shell').dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                bubbles: true,
                cancelable: true,
            })
        );
        expect(host.backRequests).toBe(0);
        host.playbackActive.set(true);
        fixture.detectChanges();
        // No route to go back to, so no arrow in watch either: only the
        // mouse's Back button and Alt+← get a step (NV-C178-m3u), which the
        // bar's screens show no pill for. The player's own Close button and
        // Escape remain the visible exits.
        expect(backTarget()?.gesturesOnly).toBe(true);
        expect(backTarget()?.escapeShortcut()).toBe(false);
        requiredQuery('app-portal-detail-shell').dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                bubbles: true,
                cancelable: true,
            })
        );
        expect(host.closeRequests).toBe(1);
        expect(host.backRequests).toBe(0);
    });

    it('lets the mouse and Alt+← close the player of a sheet without Back, one level (NV-C178-m3u)', () => {
        host.backAvailable.set(false);
        host.playbackActive.set(true);
        fixture.detectChanges();
        const step = backTarget();
        expect(step?.gesturesOnly).toBe(true);
        step?.run();
        expect(host.closeRequests).toBe(1);
        expect(host.backRequests).toBe(0);
        fixture.detectChanges();
        // Browse again: the sheet offers nothing of its own, the history
        // decides, as before.
        expect(backTarget()).toBeNull();
    });

    it.each([
        'input',
        'textarea',
        'select',
        'div[contenteditable]',
        'div[role=dialog]',
        'div[role=menu]',
    ])('leaves Escape to %s', (selector) => {
        const shell = requiredQuery('app-portal-detail-shell');
        const control = document.createElement(selector.split('[')[0]);
        if (selector.includes('contenteditable'))
            control.setAttribute('contenteditable', 'true');
        if (selector.includes('role='))
            control.setAttribute(
                'role',
                selector.includes('dialog') ? 'dialog' : 'menu'
            );
        shell.append(control);
        control.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                bubbles: true,
                cancelable: true,
            })
        );
        expect(host.backRequests).toBe(0);
        control.remove();
    });

    it('ignores held Escape and events outside this shell', () => {
        const event = () =>
            new KeyboardEvent('keydown', {
                key: 'Escape',
                bubbles: true,
                cancelable: true,
                repeat: true,
            });
        requiredQuery('app-portal-detail-shell').dispatchEvent(event());
        document.body.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                bubbles: true,
                cancelable: true,
            })
        );
        expect(host.backRequests).toBe(0);
    });

    it.each([false, true])(
        'ignores an inert shell and browser fullscreen (watch=%s)',
        (watch) => {
            host.playbackActive.set(watch);
            fixture.detectChanges();
            const shell = requiredQuery('app-portal-detail-shell');
            const escape = () =>
                shell.dispatchEvent(
                    new KeyboardEvent('keydown', {
                        key: 'Escape',
                        bubbles: true,
                        cancelable: true,
                    })
                );
            shell.setAttribute('inert', '');
            escape();
            shell.removeAttribute('inert');
            const descriptor = Object.getOwnPropertyDescriptor(
                document,
                'fullscreenElement'
            );
            Object.defineProperty(document, 'fullscreenElement', {
                configurable: true,
                value: shell,
            });
            try {
                escape();
            } finally {
                if (descriptor)
                    Object.defineProperty(
                        document,
                        'fullscreenElement',
                        descriptor
                    );
                else Reflect.deleteProperty(document, 'fullscreenElement');
            }
            expect(host.backRequests).toBe(0);
            expect(host.closeRequests).toBe(0);
        }
    );

    it('leaves Escape to a player menu even when focus remains on its trigger', () => {
        host.playbackActive.set(true);
        fixture.detectChanges();
        const menu = document.createElement('div');
        menu.setAttribute('role', 'menu');
        requiredQuery('.fake-player').append(menu);
        requiredQuery('app-portal-detail-shell').dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                bubbles: true,
                cancelable: true,
            })
        );
        expect(host.closeRequests).toBe(0);
    });
});

/** A page's waiting shell, then its loaded one, as the series sheet has. */
@Component({
    standalone: true,
    imports: [PortalDetailShellComponent],
    template: `
        @if (loaded()) {
            <app-portal-detail-shell [title]="'Show Title'">
                <div detail-episodes class="loaded-episodes">episodes</div>
            </app-portal-detail-shell>
        } @else {
            <app-portal-detail-shell [isLoading]="true" skeleton="series">
                <div detail-episodes class="waiting-episodes">waiting</div>
            </app-portal-detail-shell>
        }
    `,
})
class SwappingHostComponent {
    readonly loaded = signal(false);
}

// #32 (21 Nov 2026, seen by the fenêtre 4 in the exe): scrolled down to the
// waiting episodes, the reader was thrown back to the top when the series
// arrived — the page swaps its waiting shell for a new one, and the scroll
// lives on the shell.
describe('PortalDetailShellComponent, from waiting to loaded', () => {
    let fixture: ComponentFixture<SwappingHostComponent>;
    // jsdom lays nothing out: each element keeps the scroll it is given.
    const scrollTops = new WeakMap<Element, number>();
    const nativeScrollTop = Object.getOwnPropertyDescriptor(
        Element.prototype,
        'scrollTop'
    );

    const shell = (): HTMLElement => {
        const found = (fixture.nativeElement as HTMLElement).querySelector(
            'app-portal-detail-shell'
        );
        if (!found) throw new Error('Missing element: app-portal-detail-shell');
        return found as HTMLElement;
    };

    const scrollTo = (element: HTMLElement, top: number): void => {
        element.scrollTop = top;
        element.dispatchEvent(new Event('scroll'));
    };

    beforeEach(async () => {
        Object.defineProperty(Element.prototype, 'scrollTop', {
            configurable: true,
            get(this: Element) {
                return scrollTops.get(this) ?? 0;
            },
            set(this: Element, top: number) {
                scrollTops.set(this, top);
            },
        });
        await TestBed.configureTestingModule({
            imports: [SwappingHostComponent, TranslateModule.forRoot()],
        }).compileComponents();
        fixture = TestBed.createComponent(SwappingHostComponent);
        fixture.detectChanges();
        await fixture.whenStable();
    });

    afterEach(() => {
        fixture.destroy();
        if (nativeScrollTop) {
            Object.defineProperty(
                Element.prototype,
                'scrollTop',
                nativeScrollTop
            );
        }
    });

    it('keeps where the reader stood when the loaded shell replaces the waiting one', async () => {
        const waiting = shell();
        scrollTo(waiting, 448);

        fixture.componentInstance.loaded.set(true);
        fixture.detectChanges();
        await fixture.whenStable();

        const loaded = shell();
        expect(loaded).not.toBe(waiting);
        expect(loaded.querySelector('.loaded-episodes')).not.toBeNull();
        expect(loaded.scrollTop).toBe(448);
    });

    it('opens the next title at the top: a loaded shell leaves nothing behind', async () => {
        fixture.componentInstance.loaded.set(true);
        fixture.detectChanges();
        await fixture.whenStable();
        scrollTo(shell(), 900);

        // Another title: the page waits again, from the top.
        fixture.componentInstance.loaded.set(false);
        fixture.detectChanges();
        await fixture.whenStable();
        expect(shell().scrollTop).toBe(0);
    });

    it('forgets the waiting scroll once its page has drawn its next shell', async () => {
        scrollTo(shell(), 448);
        fixture.componentInstance.loaded.set(true);
        fixture.detectChanges();
        await fixture.whenStable();

        // The loaded shell took it; a later swap starts from its own place.
        scrollTo(shell(), 0);
        fixture.componentInstance.loaded.set(false);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.componentInstance.loaded.set(true);
        fixture.detectChanges();
        await fixture.whenStable();
        expect(shell().scrollTop).toBe(0);
    });
});

/** A head drawn from the list, then its detail, in the same shell (C141 a). */
@Component({
    standalone: true,
    imports: [PortalDetailShellComponent],
    template: `
        <app-portal-detail-shell
            [title]="'Show Title'"
            [contentKey]="contentKey()"
            [pending]="pending()"
        >
            <div detail-episodes>episodes</div>
        </app-portal-detail-shell>
    `,
})
class PendingHostComponent {
    readonly pending = signal(true);
    readonly contentKey = signal<string | null>('series:1');
}

// C141 a: the shell stays when the detail lands, but the head under the reader
// takes its own height and Chromium moved the scroll (400 → 117, seen in
// series-sheet-waiting-scroll on 25 Nov 2026): the reader stays where they stood.
describe('PortalDetailShellComponent, from a pending head to its detail', () => {
    let fixture: ComponentFixture<PendingHostComponent>;
    const scrollTops = new WeakMap<Element, number>();
    const nativeScrollTop = Object.getOwnPropertyDescriptor(
        Element.prototype,
        'scrollTop'
    );
    const shell = (): HTMLElement =>
        (fixture.nativeElement as HTMLElement).querySelector(
            'app-portal-detail-shell'
        ) as HTMLElement;
    const scrollTo = (element: HTMLElement, top: number): void => {
        element.scrollTop = top;
        element.dispatchEvent(new Event('scroll'));
    };

    beforeEach(async () => {
        Object.defineProperty(Element.prototype, 'scrollTop', {
            configurable: true,
            get(this: Element) {
                return scrollTops.get(this) ?? 0;
            },
            set(this: Element, top: number) {
                scrollTops.set(this, top);
            },
        });
        await TestBed.configureTestingModule({
            imports: [PendingHostComponent, TranslateModule.forRoot()],
        }).compileComponents();
        fixture = TestBed.createComponent(PendingHostComponent);
        fixture.detectChanges();
        await fixture.whenStable();
    });

    afterEach(() => {
        fixture.destroy();
        if (nativeScrollTop) {
            Object.defineProperty(
                Element.prototype,
                'scrollTop',
                nativeScrollTop
            );
        }
    });

    it('puts the reader back where they stood once the detail is drawn', async () => {
        const pendingShell = shell();
        scrollTo(pendingShell, 400);

        fixture.componentInstance.pending.set(false);
        // The browser's own move, its scroll event not yet dispatched.
        pendingShell.scrollTop = 117;
        fixture.detectChanges();
        await fixture.whenStable();

        expect(shell()).toBe(pendingShell);
        expect(pendingShell.scrollTop).toBe(400);
    });

    it('leaves a reader who scrolls after the detail where they go', async () => {
        fixture.componentInstance.pending.set(false);
        fixture.detectChanges();
        await fixture.whenStable();
        scrollTo(shell(), 250);

        fixture.detectChanges();
        await fixture.whenStable();
        expect(shell().scrollTop).toBe(250);
    });

    // 5-FICHE-DEPUIS-UNE-FICHE-AU-MILIEU-F4: a saga's film, its answer already
    // there, opened in the middle of its page.
    it('opens another title at the top, whether its detail is there or on its way', async () => {
        const host = fixture.componentInstance;
        const kept = shell();
        const open = async (key: string | null, pending: boolean) => {
            host.contentKey.set(key);
            host.pending.set(pending);
            fixture.detectChanges();
            await fixture.whenStable();
        };

        // From a title still waiting: its place is not given to the next one.
        scrollTo(kept, 400);
        await open('series:2', false);
        expect(kept.scrollTop).toBe(0);

        scrollTo(kept, 900);
        await open('series:3', true);
        expect(kept.scrollTop).toBe(0);
        await open('series:3', false);
        expect(kept.scrollTop).toBe(0);

        // A host between two titles has no key: the next one is another title.
        scrollTo(kept, 700);
        await open(null, false);
        expect(kept.scrollTop).toBe(700);
        await open('series:4', false);
        expect(kept.scrollTop).toBe(0);
        expect(shell()).toBe(kept);
    });
});
