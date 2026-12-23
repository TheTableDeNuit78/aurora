import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslateService } from '@ngx-translate/core';
import { NEVER, of } from 'rxjs';
import { TranslatePipe } from '@ngx-translate/core';
import { OnTouchPipe } from '@iptvnator/pipes';
import {
    WorkspaceBackPhoneSlot,
    WorkspaceBackTarget,
} from '@iptvnator/portal/shared/util';
import { WorkspaceShellHeaderComponent } from './workspace-shell-header.component';
import { LayoutSlideDirective } from '../../layout-slide.directive';

describe('WorkspaceShellHeaderComponent', () => {
    let fixture: ComponentFixture<WorkspaceShellHeaderComponent>;
    let component: WorkspaceShellHeaderComponent;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [WorkspaceShellHeaderComponent, NoopAnimationsModule],
            providers: [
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
        })
            .overrideComponent(WorkspaceShellHeaderComponent, {
                set: {
                    imports: [
                        LayoutSlideDirective,
                        MatIcon,
                        MatIconButton,
                        MatTooltip,
                        OnTouchPipe,
                        TranslatePipe,
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(WorkspaceShellHeaderComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('searchQuery', 'neo');
        fixture.componentRef.setInput('canUseSearch', true);
        fixture.componentRef.setInput(
            'searchPlaceholder',
            'WORKSPACE.SHELL.SEARCH_PLAYLIST_PLACEHOLDER'
        );
        fixture.detectChanges();
    });

    it('emits search input changes as user types', () => {
        const emitted: string[] = [];
        component.searchChanged.subscribe((value) => emitted.push(value));
        const input: HTMLInputElement = fixture.nativeElement.querySelector(
            'input[type="search"]'
        );

        input.value = 'matrix';
        input.dispatchEvent(new Event('input'));

        expect(emitted).toEqual(['matrix']);
    });

    it('leaves the search to the page that has its own field (the Search page, Idée 3)', () => {
        fixture.componentRef.setInput('searchOwnedByPage', true);
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.search-field')).toBeNull();
        expect(() =>
            component.focusSearchInput({ select: true })
        ).not.toThrow();
        expect(component.containsSearchInput(document.body)).toBe(false);

        fixture.componentRef.setInput('searchOwnedByPage', false);
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector('.search-field')
        ).not.toBeNull();
    });

    // T-ENTETE, 2nd step (Hugo, 7 Dec 2026 at 19:53, #2170): a phone's titled
    // screen writes its name after Back, without the magnifier (`favoris.html`).
    it("writes a phone's titled screen name and drops the magnifier", () => {
        const title = () =>
            fixture.nativeElement.querySelector(
                '[data-test-id="workspace-header-title"]'
            ) as HTMLElement | null;
        expect(title()).toBeNull();
        expect(
            fixture.nativeElement.querySelector('.search-field')
        ).not.toBeNull();

        fixture.componentRef.setInput('phoneTitle', 'Favoris');
        fixture.detectChanges();
        expect(title()?.tagName).toBe('H1');
        expect(title()?.textContent?.trim()).toBe('Favoris');
        expect(fixture.nativeElement.querySelector('.search-field')).toBeNull();

        fixture.componentRef.setInput('phoneTitle', null);
        fixture.detectChanges();
        expect(title()).toBeNull();
        expect(
            fixture.nativeElement.querySelector('.search-field')
        ).not.toBeNull();
    });

    // T-TEL-HISTORIQUE (Hugo, 7 Dec 2026 at 19:53, #2170): a titled phone
    // screen's action sits after its name (`historique.html:51`).
    it("draws a titled phone screen's action after its name, never without a name", () => {
        const run = jest.fn();
        const action = () =>
            fixture.nativeElement.querySelector(
                '[data-test-id="history-clear-all"]'
            ) as HTMLButtonElement | null;
        fixture.componentRef.setInput('phoneAction', {
            id: 'history-clear-all',
            icon: 'delete',
            labelKey: 'WORKSPACE.HISTORY.CLEAR_ALL',
            danger: true,
            run,
        });
        fixture.detectChanges();
        expect(action()).toBeNull();

        fixture.componentRef.setInput('phoneTitle', 'Historique');
        fixture.detectChanges();
        expect(action()).not.toBeNull();
        expect(action()?.classList).toContain('header-phone-action--danger');
        expect(action()?.textContent).toContain('WORKSPACE.HISTORY.CLEAR_ALL');
        action()?.click();
        expect(run).toHaveBeenCalledTimes(1);

        fixture.componentRef.setInput('phoneAction', null);
        fixture.detectChanges();
        expect(action()).toBeNull();
    });

    it('focuses and selects the search input on request', () => {
        const input: HTMLInputElement = fixture.nativeElement.querySelector(
            'input[type="search"]'
        );
        input.value = 'matrix';
        input.blur();

        component.focusSearchInput({ select: true });

        expect(document.activeElement).toBe(input);
        expect(input.selectionStart).toBe(0);
        expect(input.selectionEnd).toBe('matrix'.length);
    });

    it('associates the search label with the input', () => {
        const label: HTMLLabelElement =
            fixture.nativeElement.querySelector('.search-field');
        expect(label.control).toBe(
            fixture.nativeElement.querySelector('input[type="search"]')
        );
    });

    // The old Aurora's bar (barre.md § 1.0): the magnifier alone, the field
    // unfolding beside it while it holds a query (or has the focus, in CSS).
    it('shows the search as a magnifier, unfolded while it holds a query', () => {
        const field: HTMLElement =
            fixture.nativeElement.querySelector('.search-field');
        // C82 C: the registry draws it (svgIcon), so its name, not a ligature.
        expect(
            field
                .querySelector('.search-loupe mat-icon')
                ?.getAttribute('data-mat-icon-name')
        ).toBe('search');
        expect(field.classList).toContain('is-open');

        fixture.componentRef.setInput('searchQuery', '');
        fixture.detectChanges();
        expect(field.classList).not.toContain('is-open');
    });

    // Moved to the bar: the account switcher, "Add playlist" and Downloads.
    it('leaves the account, add and downloads buttons to the bar', () => {
        const host: HTMLElement = fixture.nativeElement;
        expect(host.querySelector('app-playlist-switcher')).toBeNull();
        expect(
            host.querySelector(
                'button[aria-label="WORKSPACE.SHELL.ADD_PLAYLIST"]'
            )
        ).toBeNull();
        expect(host.querySelector('.download-btn-wrap')).toBeNull();
    });

    it('does not render the removed global favorites shortcut', () => {
        const button: HTMLButtonElement | null =
            fixture.nativeElement.querySelector(
                'button[aria-label="WORKSPACE.SHELL.OPEN_GLOBAL_FAVORITES"]'
            );

        expect(button).toBeNull();
    });

    it('emits contextual header shortcut requests when configured', () => {
        const requested = jest.fn();
        component.headerShortcutRequested.subscribe(requested);
        fixture.componentRef.setInput('headerShortcut', {
            icon: 'tune',
            tooltipKey: 'shortcut.tooltip',
            ariaLabelKey: 'shortcut.aria',
            run: () => undefined,
        });
        fixture.detectChanges();

        const button: HTMLButtonElement = fixture.nativeElement.querySelector(
            'button[aria-label="shortcut.aria"]'
        );
        button.click();

        expect(requested).toHaveBeenCalledTimes(1);
    });

    // 3R-PALETTE-CTRL-K-SUPPRIMER-F1: the palette's guide command followed
    // the action's `disabled`; the header button is the guide's door now.
    it('greys the contextual header shortcut while its action reports disabled', () => {
        const disabled = signal(true);
        fixture.componentRef.setInput('headerShortcut', {
            icon: 'grid_view',
            tooltipKey: 'TOP_MENU.OPEN_EPG_GUIDE',
            ariaLabelKey: 'TOP_MENU.OPEN_EPG_GUIDE',
            disabled,
            run: () => undefined,
        });
        fixture.detectChanges();
        const button = (): HTMLButtonElement =>
            fixture.nativeElement.querySelector(
                'button[aria-label="TOP_MENU.OPEN_EPG_GUIDE"]'
            );

        expect(button().disabled).toBe(true);

        disabled.set(false);
        fixture.detectChanges();
        expect(button().disabled).toBe(false);
    });

    it('does not render the live rail toggle when the route has no rail', () => {
        expect(
            fixture.nativeElement.querySelector('.header-sidebar-toggle')
        ).toBeNull();
    });

    it('renders the live rail toggle in both rail states and emits toggle requests', () => {
        const requested = jest.fn();
        component.headerSidebarToggleRequested.subscribe(requested);
        fixture.componentRef.setInput('headerSidebarToggle', {
            expanded: true,
            tooltip: 'LAYOUT.TOGGLE_SIDEBAR_TOOLTIP',
            ariaLabel: 'LAYOUT.HIDE_CHANNELS_LIST',
        });
        fixture.detectChanges();

        const button: HTMLButtonElement = fixture.nativeElement.querySelector(
            '.header-sidebar-toggle'
        );
        expect(button.getAttribute('aria-pressed')).toBe('true');
        expect(button.getAttribute('aria-label')).toBe(
            'LAYOUT.HIDE_CHANNELS_LIST'
        );
        expect(button.classList).not.toContain(
            'header-sidebar-toggle--collapsed'
        );

        button.click();
        expect(requested).toHaveBeenCalledTimes(1);

        // The control stays in place once the rail is hidden; only its
        // pressed state, label and tint change.
        fixture.componentRef.setInput('headerSidebarToggle', {
            expanded: false,
            tooltip: 'LAYOUT.TOGGLE_SIDEBAR_TOOLTIP',
            ariaLabel: 'LAYOUT.SHOW_CHANNELS_LIST',
        });
        fixture.detectChanges();

        const collapsedButton: HTMLButtonElement =
            fixture.nativeElement.querySelector('.header-sidebar-toggle');
        expect(collapsedButton).toBe(button);
        expect(collapsedButton.getAttribute('aria-pressed')).toBe('false');
        expect(collapsedButton.getAttribute('aria-label')).toBe(
            'LAYOUT.SHOW_CHANNELS_LIST'
        );
        expect(collapsedButton.classList).toContain(
            'header-sidebar-toggle--collapsed'
        );
    });

    it('hides the live rail toggle on the settings route', () => {
        fixture.componentRef.setInput('headerSidebarToggle', {
            expanded: true,
            tooltip: 'tooltip',
            ariaLabel: 'aria',
        });
        fixture.componentRef.setInput('isSettingsRoute', true);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.header-sidebar-toggle')
        ).toBeNull();
    });

    it('hides search without playlists except on the settings route', () => {
        const searchInput = () =>
            fixture.nativeElement.querySelector('input[type="search"]');

        fixture.componentRef.setInput('hasNoPlaylists', true);
        fixture.detectChanges();
        expect(searchInput()).toBeNull();

        // Settings search needs no playlist: a fresh user can still search.
        fixture.componentRef.setInput('isSettingsRoute', true);
        fixture.detectChanges();
        expect(searchInput()).not.toBeNull();
        expect(searchInput().disabled).toBe(false);
    });

    it('renders the status chip when search metadata is provided', () => {
        fixture.componentRef.setInput(
            'searchStatusLabel',
            'Loaded channels only'
        );
        fixture.detectChanges();

        const chips = Array.from(
            (fixture.nativeElement as HTMLElement).querySelectorAll(
                '.search-chip'
            )
        ).map((element: Element) => element.textContent?.trim());

        expect(chips).toEqual(['Loaded channels only']);
    });

    it('does not render the context drawer toggle by default', () => {
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="context-drawer-toggle"]'
            )
        ).toBeNull();
    });

    it('emits context drawer toggle requests when the route has a panel', () => {
        const requested = jest.fn();
        component.contextDrawerToggleRequested.subscribe(requested);
        fixture.componentRef.setInput('showContextDrawerToggle', true);
        fixture.detectChanges();

        const button: HTMLButtonElement = fixture.nativeElement.querySelector(
            '[data-test-id="context-drawer-toggle"]'
        );
        button.click();

        expect(requested).toHaveBeenCalledTimes(1);
    });

    it('reflects the drawer state through aria-expanded', () => {
        fixture.componentRef.setInput('showContextDrawerToggle', true);
        fixture.componentRef.setInput('isContextDrawerOpen', true);
        fixture.detectChanges();

        const button: HTMLButtonElement = fixture.nativeElement.querySelector(
            '[data-test-id="context-drawer-toggle"]'
        );

        expect(button.getAttribute('aria-expanded')).toBe('true');
    });

    it('names the drawer toggle after the categories it opens', () => {
        fixture.componentRef.setInput('showContextDrawerToggle', true);
        fixture.detectChanges();

        const button: HTMLButtonElement = fixture.nativeElement.querySelector(
            '[data-test-id="context-drawer-toggle"]'
        );

        expect(button.getAttribute('aria-label')).toBe(
            'WORKSPACE.SHELL.CONTEXT_DRAWER_CATEGORIES_TOGGLE'
        );
    });

    it('focuses the drawer toggle on request', () => {
        fixture.componentRef.setInput('showContextDrawerToggle', true);
        fixture.detectChanges();

        component.focusContextDrawerToggle();

        expect(document.activeElement).toBe(
            fixture.nativeElement.querySelector(
                '[data-test-id="context-drawer-toggle"]'
            )
        );
    });

    describe('page Back', () => {
        const backButton = (): HTMLButtonElement | null =>
            fixture.nativeElement.querySelector(
                '[data-test-id="workspace-header-back"]'
            );

        const drawerToggle = (): HTMLButtonElement | null =>
            fixture.nativeElement.querySelector(
                '[data-test-id="context-drawer-toggle"]'
            );

        function setBackTarget(
            label: string | null,
            escapeShortcut: boolean,
            phoneDrawerToggle?: WorkspaceBackPhoneSlot
        ): WorkspaceBackTarget {
            const target: WorkspaceBackTarget = {
                label: signal(label),
                escapeShortcut: signal(escapeShortcut),
                phoneDrawerToggle,
                run: jest.fn(),
            };
            fixture.componentRef.setInput('backTarget', target);
            fixture.detectChanges();
            return target;
        }

        it('leads the header and emits Back requests', () => {
            const requested = jest.fn();
            component.backRequested.subscribe(requested);
            setBackTarget('Back to Downloads', true);

            const button = backButton();
            expect(
                fixture.nativeElement.querySelector('header')?.firstElementChild
            ).toBe(button);
            expect(button?.type).toBe('button');
            // The old Aurora's pill: an arrow and the word "Retour".
            expect(
                button
                    ?.querySelector('mat-icon')
                    ?.getAttribute('data-mat-icon-name')
            ).toBe('arrow_back');
            // …and drawn: the registry gives it its lucide <svg> (without
            // it, the icon would stay empty, silently).
            expect(button?.querySelector('mat-icon svg')).not.toBeNull();
            expect(button?.textContent).toContain('WORKSPACE.SHELL.BAR.BACK');
            button?.click();

            expect(requested).toHaveBeenCalledTimes(1);
        });

        it('names the page Back and announces Escape only while it applies', () => {
            setBackTarget('Back to Downloads', true);
            expect(backButton()?.getAttribute('aria-label')).toBe(
                'Back to Downloads'
            );
            expect(backButton()?.getAttribute('aria-keyshortcuts')).toBe(
                'Escape'
            );

            setBackTarget(null, false);
            // No host label: the generic translated Back.
            expect(backButton()?.getAttribute('aria-label')).toBe('BACK');
            expect(backButton()?.hasAttribute('aria-keyshortcuts')).toBe(false);
        });

        // 3R-INFOBULLES-ESC-EN-ANGLAIS-F5 (19 Dec 2026): the key in the app's
        // language (« Échap »), as the guide says it, not « Esc » for all.
        it('names Escape in its tooltip by the translated key, only while it applies', () => {
            const tooltip = () =>
                fixture.debugElement
                    .query(By.css('[data-test-id="workspace-header-back"]'))
                    .injector.get(MatTooltip).message;

            setBackTarget('Back to Downloads', true);
            expect(tooltip()).toBe(
                'Back to Downloads (WORKSPACE.SHORTCUTS.KEY_NAMES.ESCAPE)'
            );

            setBackTarget('Back to Downloads', false);
            expect(tooltip()).toBe('Back to Downloads');
        });

        it('runs the advertised Escape from the focused Back only while it applies', () => {
            const requested = jest.fn();
            component.backRequested.subscribe(requested);
            const press = (init: KeyboardEventInit = {}) => {
                const event = new KeyboardEvent('keydown', {
                    key: 'Escape',
                    bubbles: true,
                    cancelable: true,
                    ...init,
                });
                backButton()?.dispatchEvent(event);
                return event;
            };

            setBackTarget(null, true);
            press({ repeat: true });
            press({ shiftKey: true });
            expect(requested).not.toHaveBeenCalled();
            expect(press().defaultPrevented).toBe(true);
            expect(requested).toHaveBeenCalledTimes(1);

            // In watch, Escape belongs to the player's close shortcut.
            setBackTarget(null, false);
            expect(press().defaultPrevented).toBe(false);
            expect(requested).toHaveBeenCalledTimes(1);
        });

        it('renders nothing while the page has no Back, and takes the drawer toggle slot while it offers one', () => {
            expect(backButton()).toBeNull();
            fixture.componentRef.setInput('showContextDrawerToggle', true);
            setBackTarget(null, true);

            expect(
                fixture.nativeElement.querySelector(
                    '[data-test-id="context-drawer-toggle"]'
                )
            ).toBeNull();

            fixture.componentRef.setInput('backTarget', null);
            fixture.detectChanges();

            expect(backButton()).toBeNull();
            expect(
                fixture.nativeElement.querySelector(
                    '[data-test-id="context-drawer-toggle"]'
                )
            ).not.toBeNull();
        });

        it('keeps the drawer toggle after Back for a page whose sections live in the drawer', () => {
            fixture.componentRef.setInput('showContextDrawerToggle', true);
            setBackTarget(null, false, 'beside');

            expect(drawerToggle()).not.toBeNull();
            expect(backButton()?.nextElementSibling).toBe(drawerToggle());
            expect(backButton()?.classList).not.toContain(
                'header-back--yields'
            );
        });

        it('lets the history fallback yield to the drawer toggle at phone width', () => {
            fixture.componentRef.setInput('showContextDrawerToggle', true);
            setBackTarget(null, false, 'yield');

            expect(drawerToggle()).not.toBeNull();
            // Hidden by the ≤640px rule; above it the toggle itself is hidden.
            expect(backButton()?.classList).toContain('header-back--yields');

            // Routes without a drawer keep the fallback at every width.
            fixture.componentRef.setInput('showContextDrawerToggle', false);
            fixture.detectChanges();
            expect(backButton()?.classList).not.toContain(
                'header-back--yields'
            );
        });
    });

    // Idea 111: the account at work, while its pages stay free.
    it('draws a ring for the account at work: with a number it opens the loading screen, without it only turns', () => {
        const ring = () =>
            fixture.nativeElement.querySelector(
                '[data-test-id="workspace-work-ring"]'
            ) as HTMLElement | null;
        const show = (percent: number | null, label: string) => {
            fixture.componentRef.setInput('workRing', { percent, label });
            fixture.detectChanges();
        };
        const opened = jest.fn();
        component.workRingOpened.subscribe(opened);
        // Settings hides the live page's buttons, never this one.
        fixture.componentRef.setInput('isSettingsRoute', true);
        fixture.detectChanges();
        expect(ring()).toBeNull();
        const layout = component.controlsLayoutKey();

        show(37, 'Saving…');
        expect(ring()?.tagName).toBe('BUTTON');
        expect(ring()?.style.getPropertyValue('--work-ring')).toBe('37%');
        expect(ring()?.getAttribute('aria-label')).toBe('Saving… 37\u00a0%');
        expect(
            fixture.debugElement
                .query(By.css('.header-work-ring'))
                .injector.get(MatTooltip).message
        ).toBe('Saving… 37\u00a0%');
        // The controls after it are recorded where it moves them.
        expect(component.controlsLayoutKey()).not.toBe(layout);
        ring()?.click();
        expect(opened).toHaveBeenCalledTimes(1);

        show(null, 'Updating…');
        expect(ring()?.tagName).toBe('SPAN');
        expect(ring()?.getAttribute('role')).toBe('progressbar');
        expect(ring()?.getAttribute('aria-label')).toBe('Updating…');
        ring()?.click();
        expect(opened).toHaveBeenCalledTimes(1);

        fixture.componentRef.setInput('workRing', null);
        fixture.detectChanges();
        expect(ring()).toBeNull();
    });

    it('hides a yielding Back only in the phone layout', () => {
        const styleSource = readFileSync(
            join(__dirname, 'workspace-shell-header.component.scss'),
            'utf8'
        );
        const phoneStart = styleSource.indexOf('@media (max-width: 640px)');

        expect(styleSource.indexOf('.header-back--yields')).toBeGreaterThan(
            phoneStart
        );
        expect(styleSource.slice(phoneStart)).toMatch(
            /\.header-back--yields\s*\{\s*display:\s*none;/
        );
    });

    // barre.md § 2.1: the pill hangs 4px under the bar, 24px from the left.
    it('hangs the Back pill under the bar above the phone layout', () => {
        const styleSource = readFileSync(
            join(__dirname, 'workspace-shell-header.component.scss'),
            'utf8'
        );
        const pill = styleSource.match(/\n\.header-back\s*\{([^}]*)/)?.[1];

        expect(pill).toContain('position: absolute;');
        expect(pill).toContain('top: calc(100% + 4px);');
        expect(pill).toContain('left: 24px;');
        expect(pill).toContain('background: var(--app-widget-bg, #1a1a22);');
    });

    // Its rings are the bar's (the header sits inside it): the theme's ring,
    // the old iris in Aurora (keyboard-focus-ring e2e, light and dark).
    it('rings a keyboard focus with the bar’s ring, never a fixed colour', () => {
        const styleSource = readFileSync(
            join(__dirname, 'workspace-shell-header.component.scss'),
            'utf8'
        );

        expect(
            [...styleSource.matchAll(/outline: ([^;]+);/g)].map(
                ([, outline]) => outline
            )
        ).toEqual([
            '2px solid var(--bar-focus, var(--app-focus-ring))',
            '2px solid var(--bar-focus, var(--app-focus-ring))',
            '2px solid var(--bar-focus, var(--app-focus-ring))',
            'none',
            // A titled phone screen's action (« Tout vider », T-TEL-HAUT).
            '2px solid var(--bar-focus, var(--app-focus-ring))',
        ]);
    });
});
