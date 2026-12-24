import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TmdbApiService, TmdbRuntimeService } from '@iptvnator/services';
import {
    CdkConnectedOverlay,
    Overlay,
    OverlayContainer,
} from '@angular/cdk/overlay';
import { ComponentPortal } from '@angular/cdk/portal';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { By } from '@angular/platform-browser';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { VodMoreMenuComponent } from './vod-more-menu.component';
import type { VodMoreMenuSection } from './vod-more-menu.model';
import { LazyMatDialog } from '../lazy-dialog/lazy-mat-dialog';
import { dialogSize } from '../dialog-shell/dialog-size';
import { forgetTmdbTitles } from '../tmdb-match-dialog/tmdb-match-titles';

const SECTIONS: VodMoreMenuSection[] = [
    {
        labelKey: 'GROUP_A',
        items: [
            { id: 'copy', labelKey: 'COPY', testId: 'menu-copy' },
            { id: 'sources', labelKey: 'SOURCES', kind: 'sources', hint: 2 },
        ],
    },
    {
        items: [{ id: 'reset', labelKey: 'RESET', disabled: true }],
    },
];

describe('VodMoreMenuComponent', () => {
    let fixture: ComponentFixture<VodMoreMenuComponent>;
    let overlay: HTMLElement;
    let openDialog: jest.Mock;
    let resolveDialog: jest.Mock;
    let searchMovie: jest.Mock;

    beforeEach(async () => {
        forgetTmdbTitles();
        searchMovie = jest.fn().mockResolvedValue([]);
        openDialog = jest.fn();
        resolveDialog = jest.fn().mockResolvedValue({ open: openDialog });
        await TestBed.configureTestingModule({
            imports: [VodMoreMenuComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: LazyMatDialog,
                    useValue: { resolve: resolveDialog },
                },
                {
                    provide: TmdbRuntimeService,
                    useValue: {
                        isEnabled: () => true,
                        appLanguage: () => 'en',
                        apiKey: () => 'fixture-key',
                    },
                },
                { provide: TmdbApiService, useValue: { searchMovie } },
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            GROUP_A: 'Watching',
            COPY: 'Copy stream URL',
            SOURCES: 'Other sources',
            RESET: 'Reset progress',
            BACK: 'Back',
        });
        translate.use('en');
        overlay = TestBed.inject(OverlayContainer).getContainerElement();
        fixture = TestBed.createComponent(VodMoreMenuComponent);
        fixture.componentRef.setInput('sections', SECTIONS);
        fixture.componentRef.setInput('label', 'More');
        fixture.componentRef.setInput('testId', 'more');
        fixture.detectChanges();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    function trigger(): HTMLButtonElement {
        return (fixture.nativeElement as HTMLElement).querySelector(
            '[data-testid="more"]'
        )!;
    }

    function rows(): HTMLButtonElement[] {
        return Array.from(
            overlay.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
        );
    }

    it('opens on click with groups, hints and disabled rows, and emits the chosen id', () => {
        trigger().click();
        fixture.detectChanges();
        expect(trigger().getAttribute('aria-expanded')).toBe('true');
        expect(overlay.querySelector('[role="menu"]')).toBeTruthy();
        expect(overlay.textContent).toContain('Watching');
        expect(overlay.textContent).toContain('Other sources');
        expect(
            overlay.querySelector('.more-menu__hint')?.textContent?.trim()
        ).toBe('2');
        const reset = rows().find((row) => row.textContent?.includes('Reset'))!;
        expect(reset.disabled).toBe(true);

        const spy = jest.fn();
        fixture.componentInstance.selected.subscribe(spy);
        overlay
            .querySelector<HTMLButtonElement>('[data-test-id="menu-copy"]')!
            .click();
        fixture.detectChanges();
        expect(spy).toHaveBeenCalledWith('copy');
        expect(overlay.querySelector('[role="menu"]')).toBeNull();
    });

    it('offers correction only with an item context and enabled TMDB', () => {
        fixture.componentRef.setInput('tmdbMatch', {
            title: 'Movie',
            identity: {
                provider: 'stalker',
                playlistId: 'source',
                mediaType: 'movie',
                itemId: '42',
            },
        });
        fixture.detectChanges();
        trigger().click();
        fixture.detectChanges();
        expect(
            overlay.querySelector('[data-test-id="tmdb-match-menu"]')
        ).not.toBeNull();
        fixture.componentInstance.close();
        jest.spyOn(
            TestBed.inject(TmdbRuntimeService),
            'isEnabled'
        ).mockReturnValue(false);
        fixture.componentRef.setInput('tmdbMatch', {
            title: 'Other movie',
            identity: {
                provider: 'stalker',
                playlistId: 'source',
                mediaType: 'movie',
                itemId: '43',
            },
        });
        fixture.detectChanges();
        trigger().click();
        fixture.detectChanges();
        expect(
            overlay.querySelector('[data-test-id="tmdb-match-menu"]')
        ).toBeNull();
    });

    it('opens the correction dialog lazily with the displayed item and closes the menu', async () => {
        const context = {
            title: 'Synthetic Movie Alpha',
            identity: {
                provider: 'stalker',
                playlistId: 'synthetic-source',
                mediaType: 'movie',
                itemId: '42',
            },
        };
        fixture.componentRef.setInput('tmdbMatch', context);
        fixture.detectChanges();
        const selected = jest.fn();
        fixture.componentInstance.selected.subscribe(selected);
        const opened = new Promise<void>((resolve) =>
            openDialog.mockImplementation(() => resolve())
        );
        trigger().click();
        fixture.detectChanges();
        // The click comes before the file its row asked for: the dialog asks
        // for its titles, the row no longer does. Both in one timer: zone.js,
        // loaded by the tests alone, hands the file over between two listeners
        // of a click made outside a task, while the menu is still open.
        setTimeout(() => {
            fixture.componentInstance.rowReached({
                id: 'tmdb-match',
                labelKey: 'TMDB_MATCH.MENU',
            });
            overlay
                .querySelector<HTMLButtonElement>(
                    '[data-test-id="tmdb-match-menu"]'
                )!
                .click();
        });
        await opened;
        await new Promise((done) => setTimeout(done));
        expect(searchMovie).not.toHaveBeenCalled();
        fixture.detectChanges();
        const component =
            await import('../tmdb-match-dialog/tmdb-match-dialog.component');
        expect(openDialog).toHaveBeenCalledWith(
            component.TmdbMatchDialogComponent,
            {
                ...dialogSize('md'),
                data: context,
                autoFocus: 'input',
            }
        );
        expect(overlay.querySelector('[role="menu"]')).toBeNull();
        expect(selected).not.toHaveBeenCalled();
    });

    it.each(['pointerenter', 'focus'])(
        'asks the first titles of the correction once, on %s of its row alone',
        async (event) => {
            fixture.componentRef.setInput('tmdbMatch', {
                title: 'Synthetic Movie Alpha',
                identity: {
                    provider: 'stalker',
                    playlistId: 'synthetic-source',
                    mediaType: 'movie',
                    itemId: '42',
                },
            });
            fixture.detectChanges();
            trigger().click();
            fixture.detectChanges();
            const reach = async (testId: string) => {
                overlay
                    .querySelector(`[data-test-id="${testId}"]`)!
                    .dispatchEvent(new Event(event));
                await import('../tmdb-match-dialog/tmdb-match-titles');
                await new Promise((done) => setTimeout(done));
            };
            await reach('menu-copy');
            expect(searchMovie).not.toHaveBeenCalled();
            expect(resolveDialog).not.toHaveBeenCalled();
            await reach('tmdb-match-menu');
            await reach('tmdb-match-menu');
            expect(searchMovie.mock.calls).toEqual([
                ['Synthetic Movie Alpha', null, 'en-US', 'fixture-key'],
            ]);
            expect(resolveDialog).toHaveBeenCalled();
            expect(openDialog).not.toHaveBeenCalled();
        }
    );

    it.each(['missing item', 'disabled TMDB'])(
        'ignores a stale correction action with %s',
        (reason) => {
            if (reason === 'disabled TMDB') {
                fixture.componentRef.setInput('tmdbMatch', {
                    title: 'Synthetic Movie Alpha',
                    identity: {
                        provider: 'stalker',
                        playlistId: 'synthetic-source',
                        mediaType: 'movie',
                        itemId: '42',
                    },
                });
                jest.spyOn(
                    TestBed.inject(TmdbRuntimeService),
                    'isEnabled'
                ).mockReturnValue(false);
            }
            fixture.componentInstance.select({
                id: 'tmdb-match',
                labelKey: 'TMDB_MATCH.MENU',
            });
            expect(resolveDialog).not.toHaveBeenCalled();
            expect(openDialog).not.toHaveBeenCalled();
        }
    );

    it('moves focus with the arrow keys and closes on Escape', () => {
        trigger().click();
        fixture.detectChanges();
        const [first, second] = rows();
        first.focus();
        const menu = overlay.querySelector<HTMLElement>('[role="menu"]')!;
        menu.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })
        );
        expect(document.activeElement).toBe(second);
        menu.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })
        );
        expect(document.activeElement).toBe(first);

        menu.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
        fixture.detectChanges();
        expect(fixture.componentInstance.isOpen()).toBe(false);
    });

    it('switches to the sources panel, moves focus into it, and back', async () => {
        fixture.componentRef.setInput('sources', []);
        trigger().click();
        fixture.detectChanges();
        const placed = jest.spyOn(
            fixture.debugElement
                .queryAllNodes(By.directive(CdkConnectedOverlay))[0]
                .injector.get(CdkConnectedOverlay).overlayRef,
            'updatePosition'
        );
        rows()
            .find((row) => row.textContent?.includes('Other sources'))!
            .click();
        fixture.detectChanges();
        // The sources are wider than the menu: the panel is placed again, and
        // again for the menu that comes back.
        expect(placed).toHaveBeenCalledTimes(1);
        expect(fixture.componentInstance.view()).toBe('sources');
        expect(overlay.querySelector('app-vod-sources-menu')).toBeTruthy();
        // The focused row is gone; keyboard focus lands on the panel's first control.
        await new Promise((resolve) => setTimeout(resolve));
        expect(document.activeElement).toBe(
            overlay.querySelector('.more-menu__back')
        );
        overlay.querySelector<HTMLButtonElement>('.more-menu__back')!.click();
        fixture.detectChanges();
        expect(fixture.componentInstance.view()).toBe('menu');
        expect(placed).toHaveBeenCalledTimes(2);
    });

    it('closes on Escape while a tooltip of one of its rows is on top', () => {
        trigger().click();
        fixture.detectChanges();
        // The dispatcher hands a keydown to the topmost overlay only.
        const tooltip = TestBed.inject(Overlay).create();
        tooltip.attach(new ComponentPortal(MatIcon));
        const tooltipKeys = jest.fn();
        tooltip.keydownEvents().subscribe(tooltipKeys);
        const pageKeys = jest.fn();
        document.addEventListener('keydown', pageKeys);

        rows()[0].dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
        fixture.detectChanges();

        expect(fixture.componentInstance.isOpen()).toBe(false);
        expect(document.activeElement).toBe(trigger());
        // Nothing beneath (a sheet, a dialog) takes the same key.
        expect(pageKeys).not.toHaveBeenCalled();
        document.removeEventListener('keydown', pageKeys);
        tooltip.dispose();
    });

    it('paints a danger row red and gives a row its tooltip, by key or by text (S2-15)', () => {
        TestBed.inject(TranslateService).setTranslation(
            'en',
            { HINT: 'Puts it back in the queue' },
            true
        );
        fixture.componentRef.setInput('sections', [
            {
                items: [
                    {
                        id: 'again',
                        labelKey: 'COPY',
                        testId: 'menu-again',
                        tooltipKey: 'HINT',
                        tooltip: 'not this one',
                    },
                    {
                        id: 'gone',
                        labelKey: 'RESET',
                        testId: 'menu-gone',
                        tone: 'danger',
                        tooltip: 'D:\\Films\\Orbite Basse.mp4',
                    },
                    { id: 'plain', labelKey: 'SOURCES', testId: 'menu-plain' },
                ],
            },
        ]);
        trigger().click();
        fixture.detectChanges();
        const row = (testId: string) =>
            overlay.querySelector<HTMLElement>(`[data-test-id="${testId}"]`)!;
        const tip = (testId: string) =>
            fixture.debugElement
                .queryAll(By.directive(MatTooltip))
                .find((node) => node.nativeElement === row(testId))!
                .injector.get(MatTooltip);

        expect(row('menu-gone').classList).toContain('more-menu__item--danger');
        expect(row('menu-again').classList).not.toContain(
            'more-menu__item--danger'
        );
        // A key wins over a text; a row with neither shows no tooltip.
        expect(tip('menu-again').message).toBe('Puts it back in the queue');
        expect(tip('menu-again').disabled).toBe(false);
        expect(tip('menu-gone').message).toBe('D:\\Films\\Orbite Basse.mp4');
        expect(tip('menu-plain').disabled).toBe(true);
    });

    // C475 B (taken at night, 10 Dec 2026 at 09:27): a « ⋯ » that does
    // nothing is not drawn, rather than greyed (IPTVnator's rule); a row that
    // arrives brings it back.
    it('hides the whole « ⋯ » when there are no rows, back with one', () => {
        const host = fixture.nativeElement as HTMLElement;
        expect(host.hidden).toBe(false);
        fixture.componentRef.setInput('sections', [{ items: [] }]);
        fixture.detectChanges();
        expect(fixture.componentInstance.menuSections()).toEqual([]);
        expect(host.hidden).toBe(true);
        // Still disabled under it: nothing opens it from the keyboard.
        expect(trigger().disabled).toBe(true);
        fixture.componentRef.setInput('sections', SECTIONS);
        fixture.detectChanges();
        expect(host.hidden).toBe(false);
        expect(trigger().disabled).toBe(false);
    });

    it('lets `hidden` win over its inline-flex host in its sheet', () => {
        const sheet = readFileSync(
            resolve(
                process.cwd(),
                'libs/ui/components/src/lib/detail-ui/vod-more-menu.component.scss'
            ),
            'utf8'
        );
        expect(sheet).toMatch(
            /:host\(\[hidden\]\)\s*\{\s*display:\s*none;\s*\}/
        );
    });

    // The old `.menuActionsListe` (styles.css:4813-4822), the bare « ⋯ » and
    // the labelled button alike: under the button, left edges aligned, 4 px
    // lower (`margin: 4px 0`); short of room, above it, then right edges
    // aligned (`position-try-fallbacks: flip-block, flip-inline,
    // flip-block flip-inline`).
    const OLD_PLACES = [
        expect.objectContaining({
            originX: 'start',
            originY: 'bottom',
            overlayX: 'start',
            overlayY: 'top',
            offsetY: 4,
        }),
        expect.objectContaining({
            originX: 'start',
            originY: 'top',
            overlayX: 'start',
            overlayY: 'bottom',
            offsetY: -4,
        }),
        expect.objectContaining({
            originX: 'end',
            originY: 'bottom',
            overlayX: 'end',
            overlayY: 'top',
            offsetY: 4,
        }),
        expect.objectContaining({
            originX: 'end',
            originY: 'top',
            overlayX: 'end',
            overlayY: 'bottom',
            offsetY: -4,
        }),
    ];

    it('keeps the bare « ⋯ » and its tooltip name, and opens its list where the old one opened', () => {
        const button = trigger();
        expect(button.classList).not.toContain('more-trigger--labelled');
        expect(button.getAttribute('aria-label')).toBe('More');
        expect(button.querySelectorAll('mat-icon')).toHaveLength(1);
        expect(fixture.componentInstance.overlayPositions).toEqual(OLD_PLACES);
    });

    it('names a labelled button by its word, with its icon and chevron, and opens under its left edge', () => {
        // The old series sheet's « ⬇ Télécharger ▾ » (`.menuActions > .btn`).
        fixture.componentRef.setInput('triggerLabel', 'Download');
        fixture.componentRef.setInput('triggerIcon', 'download');
        fixture.detectChanges();
        const button = trigger();
        expect(button.classList).toContain('more-trigger--labelled');
        expect(button.textContent?.trim()).toBe('Download');
        // The visible word is the name: no second, different one.
        expect(button.getAttribute('aria-label')).toBeNull();
        expect(button.querySelector('.more-trigger__icon')).toBeTruthy();
        expect(button.querySelector('.more-trigger__chevron')).toBeTruthy();
        expect(fixture.componentInstance.overlayPositions).toEqual(OLD_PLACES);

        trigger().click();
        fixture.detectChanges();
        expect(button.getAttribute('aria-expanded')).toBe('true');
        expect(
            overlay.querySelector('[role="menu"]')?.getAttribute('aria-label')
        ).toBe('Download');
    });
});

describe('VodMoreMenuComponent, no « Open in <account> » (C152 c)', () => {
    // Hugo, 27 Nov 2026 at 02:12 (C152 c): « je pense qu'il faudrait
    // supprimer cette option en soi comme elle faisait rien de base avant ».
    // A sheet opened from Favourites or Recent led to the same sheet in its
    // account: only the top tab changed. The row is gone from every film and
    // series sheet; a channel keeps its own « Open in » (unified live tab).
    let fixture: ComponentFixture<VodMoreMenuComponent>;
    let overlay: HTMLElement;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [VodMoreMenuComponent, TranslateModule.forRoot()],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            PORTALS: {
                VIEW_IN_PORTAL: 'View in portal',
                VIEW_IN_PORTAL_TOOLTIP: 'Open in {{name}}',
            },
        });
        translate.use('en');
        overlay = TestBed.inject(OverlayContainer).getContainerElement();
        fixture = TestBed.createComponent(VodMoreMenuComponent);
        fixture.componentRef.setInput('label', 'More');
    });

    it('lists only its own actions, the first one first', () => {
        fixture.componentRef.setInput('sections', SECTIONS);
        fixture.detectChanges();
        fixture.nativeElement.querySelector('button').click();
        fixture.detectChanges();

        const rows = Array.from(
            overlay.querySelectorAll('[role="menuitem"]')
        ).map((row) => row.getAttribute('data-menu-item'));
        expect(rows).toEqual(['copy', 'sources', 'reset']);
        expect(
            overlay.querySelector('[data-menu-item="view-in-portal"]')
        ).toBeNull();
        expect(
            overlay.querySelector('[data-testid="collection-view-in-portal"]')
        ).toBeNull();
        expect(overlay.textContent).not.toMatch(/Open in|View in portal/);
    });

    it('leaves « ⋯ » shut while the sheet has no action yet, rather than a row that leads nowhere', () => {
        fixture.componentRef.setInput('sections', []);
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('button').disabled).toBe(
            true
        );
    });
});
