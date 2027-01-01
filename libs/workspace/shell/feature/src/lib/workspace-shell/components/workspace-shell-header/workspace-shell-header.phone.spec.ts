import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { OnTouchPipe } from '@iptvnator/pipes';
import { NEVER, of } from 'rxjs';
import { LayoutSlideDirective } from '../../layout-slide.directive';
import { TOUCH_PHONE_MEDIA } from '../../services/helpers/touch-phone';
import { WorkspaceShellHeaderComponent } from './workspace-shell-header.component';

// The phone's mock-ups (Hugo, 7 Dec 2026 at 19:53, #2170): on a phone held
// upright the top bar is one line of 56px — « Aurora » (or Back), then 40px
// rounds — and the search folds into its magnifier, opening across the bar.
// Compiled from the real stylesheets, from the workspace root, as
// `content-hero.under-bar.spec.ts`.
const ROOT = process.cwd();
const DIR = 'libs/workspace/shell/feature/src/lib/workspace-shell/components';
const PHONE =
    '@media (hover: none) and (pointer: coarse) and (max-width: 699px)';
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

function compiled(sheet: string): string {
    return compile(resolve(ROOT, DIR, sheet), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** The phone blocks' text, and the sheet without them. */
function split(css: string): { phone: string; rest: string } {
    let phone = '';
    let rest = '';
    let at = 0;
    for (;;) {
        const start = css.indexOf(PHONE, at);
        if (start < 0) break;
        const open = css.indexOf('{', start);
        let depth = 1;
        let end = open + 1;
        while (depth > 0) {
            if (css[end] === '{') depth++;
            if (css[end] === '}') depth--;
            end++;
        }
        rest += css.slice(at, start);
        phone += css.slice(open + 1, end - 1);
        at = end;
    }
    return { phone, rest: rest + css.slice(at) };
}

/** Every declaration of the rules that name exactly this selector. */
function declarations(css: string, selector: string): string {
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, selectors]) =>
            selectors
                .split(',')
                .map((s) => s.trim())
                .includes(selector)
        )
        .map(([, , body]) => body.replace(/\s+/g, ' ').trim())
        .join(' ');
}

describe('the top bar on a phone held upright', () => {
    const header = split(
        compiled('workspace-shell-header/workspace-shell-header.component.scss')
    );
    const rail = split(
        compiled('workspace-shell-rail/workspace-shell-rail.component.scss')
    );

    it('is one line of 56px, 16px from the edges, its screens elsewhere', () => {
        const bar = declarations(rail.phone, '.app-rail');
        expect(bar).toContain('flex-wrap: nowrap;');
        // Under the phone's time, the bar behind both (the mobile app, 6.7).
        expect(bar).toContain(
            'height: calc(56px + env(safe-area-inset-top, 0px));'
        );
        expect(bar).toContain('padding: env(safe-area-inset-top, 0px) 16px 0;');
        expect(declarations(rail.phone, '.rail-scroller')).toContain(
            'display: none;'
        );
        expect(declarations(rail.phone, '.bar-brand.is-yielding')).toContain(
            'display: none;'
        );
    });

    it('joins the header to that line, and folds the search into its magnifier', () => {
        expect(declarations(header.phone, ':host')).toContain(
            'display: contents;'
        );
        expect(declarations(header.phone, '.workspace-header')).toContain(
            'display: contents;'
        );
        expect(declarations(header.phone, '.search-loupe')).toContain(
            'display: inline-flex;'
        );
        const folded = declarations(header.phone, '.search-field .search-box');
        expect(folded).toContain('width: 40px;');
        expect(folded).toContain('opacity: 0;');
        const open = declarations(
            header.phone,
            '.search-field:focus-within .search-box'
        );
        expect(open).toContain('position: absolute;');
        // On the bar's line, never over the phone's time.
        expect(open).toContain(
            'top: calc(8px + env(safe-area-inset-top, 0px));'
        );
        expect(open).toContain('left: 16px;');
        expect(open).toContain('right: 16px;');
        expect(open).toContain('opacity: 1;');
    });

    // 3R-TEL-LOUPE-DROITE (the phone's mock-ups, `accueil.html:23-27`): the
    // magnifier at the right, before ☆ and ⚙. The narrow window's rule
    // (≤640px) let the folded field grow across the bar, which drew the
    // magnifier just after « Aurora ».
    it('keeps the magnifier at the right, before the star and the wheel', () => {
        const field = declarations(header.phone, '.search-field');
        expect(field).toContain('flex: none;');
        expect(field).toContain('min-width: 0;');
        // The button that opens the search page: after « Aurora » and its
        // auto margin, before the rail's rounds (order 2).
        const loupe = declarations(header.phone, '.search-loupe--page');
        expect(loupe).toContain('order: 1;');
        // Only the field's magnifier, a drawing under the field, lets the
        // click through; the phone's is a button.
        expect(
            declarations(header.rest, '.search-field .search-loupe')
        ).toContain('pointer-events: none;');
        expect(declarations(header.rest, '.search-loupe')).not.toContain(
            'pointer-events'
        );
    });

    // 4.63: the ring of an account at work comes and goes by itself. Without
    // an order of its own it stands before every round on the right, which
    // then stays where it was under the finger; on the search page, after
    // the open field.
    it('lets the ring come and go without moving a round', () => {
        const order = (selector: string) =>
            /(?:^| )order: (-?\d+);/.exec(
                declarations(header.phone, selector)
            )?.[1];
        expect(order('.header-work-ring')).toBeUndefined();
        for (const later of [
            '.header-phone-action',
            '.context-drawer-toggle',
            '.search-field',
            '.search-loupe--page',
            '.search-field--screen ~ .header-work-ring',
        ]) {
            expect([later, order(later)]).toEqual([later, '1']);
        }
    });

    // The search page takes its query from the bar's field (it has none of
    // its own): there the field is open across the bar — its palette
    // button gone with the command palette (3R-PALETTE-CTRL-K-SUPPRIMER-F1).
    it("opens the field across the search page's bar, without a palette button", () => {
        const screen = '.search-field.search-field--screen';
        expect(declarations(header.phone, screen)).toContain('flex: 1 1 0;');
        const box = declarations(header.phone, `${screen} .search-box`);
        expect(box).toContain('position: static;');
        expect(box).toContain('width: auto;');
        expect(box).toContain('margin-right: 0;');
        expect(box).toContain('opacity: 1;');
        expect(declarations(header.phone, `${screen} .search-loupe`)).toContain(
            'display: none;'
        );
        expect(header.phone + header.rest).not.toContain('command-trigger');
    });

    it('puts Back first, as a round, the history one included', () => {
        for (const back of ['.header-back', '.header-back--yields']) {
            const rule = declarations(header.phone, back);
            expect(rule).toContain('order: -1;');
            expect(rule).toContain('display: inline-flex;');
            expect(rule).toContain('border-radius: 50%;');
        }
    });

    // Off the phone nothing moves: the PC's fold and the phones' (≤640px)
    // second line are still written as before.
    it('leaves the PC and the narrow window as they were', () => {
        expect(declarations(header.rest, '.search-box')).toContain(
            'margin-right: -46px;'
        );
        expect(declarations(header.rest, ':host')).toContain('order: 10;');
        expect(declarations(rail.rest, '.app-rail')).toContain(
            'flex-wrap: wrap;'
        );
    });
});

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

// 3R-TEL-LOUPE-DROITE (Hugo's phone mock-ups, 8 Dec 2026): on a phone held
// upright the magnifier is a round of the bar that opens the search page —
// where Enter would lead (an Xtream account) —, and the PC keeps its field.
describe('the magnifier on a phone held upright', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
    let phoneQuery: FakeMediaQueryList;
    let fixture: ComponentFixture<WorkspaceShellHeaderComponent>;

    /** The device: a phone held upright answers the shell's query. */
    function onDevice(phone: boolean): void {
        phoneQuery = new FakeMediaQueryList(TOUCH_PHONE_MEDIA, phone);
        const matchMedia = (query: string): MediaQueryList =>
            query === TOUCH_PHONE_MEDIA
                ? phoneQuery
                : new FakeMediaQueryList(
                      query,
                      phone && query === '(hover: none) and (pointer: coarse)'
                  );
        Object.defineProperty(globalThis, 'matchMedia', {
            configurable: true,
            writable: true,
            value: matchMedia,
        });
    }

    async function render(
        inputs: Record<string, unknown>
    ): Promise<HTMLElement> {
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
                        currentLang: 'fr',
                        defaultLang: 'fr',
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
        fixture.componentRef.setInput('canUseSearch', true);
        for (const [name, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(name, value);
        }
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    /** True when `later` comes after `earlier` in the document. */
    function follows(earlier: Element, later: Element): boolean {
        return (
            (earlier.compareDocumentPosition(later) &
                Node.DOCUMENT_POSITION_FOLLOWING) !==
            0
        );
    }

    afterEach(() => {
        TestBed.resetTestingModule();
        if (original) {
            Object.defineProperty(globalThis, 'matchMedia', original);
        } else {
            Reflect.deleteProperty(globalThis, 'matchMedia');
        }
    });

    it('is a button after the bar items on its left, that opens the search page', async () => {
        onDevice(true);
        const host = await render({
            searchOpensPage: true,
            showContextDrawerToggle: true,
            workRing: { percent: 37, label: 'Enregistrement…' },
        });
        // 4.63: after « Continuer sans attendre », the phone's only sign of
        // the 83 MB still coming, and its only way to stop them.
        const ring = () =>
            host.querySelector<HTMLElement>(
                '[data-test-id="workspace-work-ring"]'
            );
        const asked = jest.fn();
        fixture.componentInstance.workRingOpened.subscribe(asked);
        expect(ring()?.tagName).toBe('BUTTON');
        expect(ring()?.getAttribute('aria-label')).toBe(
            'Enregistrement… 37\u00a0%'
        );
        ring()?.click();
        expect(asked).toHaveBeenCalledTimes(1);
        // An update in place: it only turns, nothing to open.
        fixture.componentRef.setInput('workRing', {
            percent: null,
            label: 'Mise à jour…',
        });
        fixture.detectChanges();
        expect(ring()?.tagName).toBe('SPAN');
        expect(ring()?.getAttribute('aria-label')).toBe('Mise à jour…');

        const loupe = host.querySelector<HTMLButtonElement>(
            'button.search-loupe'
        );
        expect(loupe).not.toBeNull();
        expect(loupe?.type).toBe('button');
        expect(loupe?.classList).toContain('bar-round');
        expect(loupe?.classList).toContain('search-loupe--page');
        expect(loupe?.getAttribute('aria-label')).toBe(
            'WORKSPACE.SHELL.SEARCH_LABEL'
        );
        // No field to unfold on the bar any more: the page holds it.
        expect(host.querySelector('.search-field')).toBeNull();
        expect(host.querySelector('#workspace-shell-search-input')).toBeNull();
        // Where the field was: after the drawer toggle, before the page's
        // own buttons.
        const toggle = host.querySelector('.context-drawer-toggle');
        const actions = host.querySelector('.header-actions');
        expect(toggle).not.toBeNull();
        expect(actions).not.toBeNull();
        expect(follows(toggle as Element, loupe as Element)).toBe(true);
        expect(follows(loupe as Element, actions as Element)).toBe(true);

        const opened = jest.fn();
        const typed = jest.fn();
        fixture.componentInstance.searchPageRequested.subscribe(opened);
        fixture.componentInstance.searchChanged.subscribe(typed);
        loupe?.click();
        expect(opened).toHaveBeenCalledTimes(1);
        expect(typed).not.toHaveBeenCalled();
    });

    it('keeps the field in its magnifier where no page searches (an M3U list)', async () => {
        onDevice(true);
        const host = await render({
            searchOpensPage: false,
            backTarget: {
                label: () => 'Retour à la liste',
                escapeShortcut: () => true,
            },
            headerSidebarToggle: {
                expanded: true,
                tooltip: 'Basculer la liste (Ctrl+B)',
                ariaLabel: 'Masquer la liste',
            },
        });

        // A finger kept on a button shows its hint: no key in it
        // (3R-TEL-BULLES-CTRL-F8).
        const hint = (css: string) =>
            fixture.debugElement.query(By.css(css)).injector.get(MatTooltip)
                .message;
        expect(hint('.header-back')).toBe('Retour à la liste');
        expect(hint('.search-field')).toBe('WORKSPACE.SHELL.SEARCH_LABEL');
        expect(hint('.header-sidebar-toggle')).toBe('Masquer la liste');

        expect(host.querySelector('button.search-loupe')).toBeNull();
        expect(
            host.querySelector(
                'label.search-field #workspace-shell-search-input'
            )
        ).not.toBeNull();
        expect(
            host.querySelector('label.search-field span.search-loupe')
        ).not.toBeNull();
    });

    it('leaves the PC its field, the magnifier a drawing beside it', async () => {
        onDevice(false);
        const host = await render({ searchOpensPage: true });

        expect(host.querySelector('button.search-loupe')).toBeNull();
        expect(
            host.querySelector(
                'label.search-field #workspace-shell-search-input'
            )
        ).not.toBeNull();
        const drawing = host.querySelector('.search-loupe');
        expect(drawing?.tagName).toBe('SPAN');
        expect(drawing?.getAttribute('aria-hidden')).toBe('true');
    });

    it('gives the field back when the phone turns', async () => {
        onDevice(true);
        const host = await render({ searchOpensPage: true });
        expect(host.querySelector('button.search-loupe')).not.toBeNull();

        phoneQuery.matches = false;
        phoneQuery.dispatchEvent(new Event('change'));
        fixture.detectChanges();

        expect(host.querySelector('button.search-loupe')).toBeNull();
        expect(
            host.querySelector('#workspace-shell-search-input')
        ).not.toBeNull();
    });

    it('draws no magnifier on a titled screen, nor without an account', async () => {
        onDevice(true);
        const host = await render({
            searchOpensPage: true,
            phoneTitle: 'Favoris',
        });
        expect(host.querySelector('.search-loupe')).toBeNull();

        fixture.componentRef.setInput('phoneTitle', null);
        fixture.componentRef.setInput('hasNoPlaylists', true);
        fixture.detectChanges();
        expect(host.querySelector('.search-loupe')).toBeNull();
    });

    // 3R-TEL-DIRECT-BOUTON-GUIDE-F6 (Hugo, 8 Dec 2026 at 02:31: « Je veux
    // toujours pas de guide sur le téléphone »): the live page's guide button,
    // an account's as a playlist's, is the PC's.
    it.each(['xtream-epg-guide', 'm3u-epg-guide'])(
        'draws no guide button (%s) on the phone, and gives it back off it',
        async (id) => {
            onDevice(true);
            const action = {
                id,
                icon: 'grid_view',
                tooltipKey: 'TOP_MENU.OPEN_EPG_GUIDE',
                ariaLabelKey: 'TOP_MENU.OPEN_EPG_GUIDE',
                run: jest.fn(),
            };
            const host = await render({ headerShortcut: action });
            const button = () => host.querySelector('.header-shortcut');
            expect(button()).toBeNull();

            // Any other page's button stays on the phone.
            fixture.componentRef.setInput('headerShortcut', {
                ...action,
                id: 'another-action',
            });
            fixture.detectChanges();
            expect(button()).not.toBeNull();

            fixture.componentRef.setInput('headerShortcut', action);
            phoneQuery.matches = false;
            phoneQuery.dispatchEvent(new Event('change'));
            fixture.detectChanges();
            expect(button()?.getAttribute('data-test-id')).toBe(id);
        }
    );

    // Its ⚡ opened the command palette, gone from the app
    // (3R-PALETTE-CTRL-K-SUPPRIMER-F1): the field holds its input alone.
    it("opens the field on the search page's bar, with no button inside", async () => {
        onDevice(true);
        // The page left still has its own buttons while this bar is ahead.
        const host = await render({
            phoneSearchScreen: true,
            headerShortcut: {
                id: 'a-page-action',
                icon: 'grid_view',
                tooltipKey: 'TOP_MENU.OPEN_EPG_GUIDE',
                ariaLabelKey: 'TOP_MENU.OPEN_EPG_GUIDE',
                run: jest.fn(),
            },
            headerSidebarToggle: {
                expanded: true,
                tooltip: 'Basculer la liste (Ctrl+B)',
                ariaLabel: 'Masquer la liste',
            },
        });
        expect(host.querySelectorAll('.header-actions button')).toHaveLength(0);

        const field = host.querySelector('label.search-field');
        expect(field?.classList).toContain('search-field--screen');
        expect(
            field?.querySelector('#workspace-shell-search-input')
        ).not.toBeNull();
        expect(host.querySelector('button.search-loupe')).toBeNull();
        expect(field?.querySelectorAll('button')).toHaveLength(0);
        expect(host.querySelector('.command-trigger')).toBeNull();
    });
});
