import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatMenuTrigger } from '@angular/material/menu';
import { MatSnackBar } from '@angular/material/snack-bar';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { Subject } from 'rxjs';
import type {
    PortalCatalogCardActions,
    PortalCatalogGridFavorites,
    PortalCatalogHiddenTitle,
    PortalCatalogHiddenTitles,
    PortalCatalogTitleLists,
} from '@iptvnator/portal/shared/util';
import { CatalogCardMenuComponent } from './catalog-card-menu.component';
import { CatalogHiddenToastComponent } from './catalog-hidden-toast.component';

// C73 B (Hugo, 18 Nov 2026 at 20:05): the old card's « Masquer ce titre »
// (`MediaCard.tsx:236-263`): its right-click menu, then « Masqué » and its
// name in a toast that can undo it.
describe('CatalogCardMenuComponent', () => {
    let fixture: ComponentFixture<CatalogCardMenuComponent>;
    let action: Subject<void>;
    let snackBar: { openFromComponent: jest.Mock };
    const dune: PortalCatalogHiddenTitle = { type: 'vod', name: 'Dune' };
    const supported = signal(true);
    const hiddenTitles = {
        supported,
        count: signal(0),
        hide: jest.fn(),
        unhide: jest.fn(),
        unhideShown: jest.fn(),
    } satisfies PortalCatalogHiddenTitles;

    beforeEach(async () => {
        supported.set(true);
        hiddenTitles.hide.mockReset().mockReturnValue(dune);
        hiddenTitles.unhide.mockReset();
        action = new Subject<void>();
        snackBar = {
            openFromComponent: jest.fn(() => ({
                onAction: () => action.asObservable(),
            })),
        };
        await TestBed.configureTestingModule({
            imports: [CatalogCardMenuComponent, NoopAnimationsModule],
            providers: [
                { provide: MatSnackBar, useValue: snackBar },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string, params?: object) =>
                            params ? `${key} ${JSON.stringify(params)}` : key,
                    },
                },
            ],
        })
            .overrideComponent(CatalogCardMenuComponent, {
                remove: { imports: [TranslatePipe] },
                add: {
                    imports: [
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                },
            })
            .compileComponents();
        fixture = TestBed.createComponent(CatalogCardMenuComponent);
    });

    afterEach(() => fixture.destroy());

    const request = (item: Record<string, unknown> = { title: 'Dune' }) => ({
        item,
        clientX: 140,
        clientY: 220,
        event: new MouseEvent('contextmenu', { cancelable: true }),
    });
    const opened = async (given = request()) => {
        fixture.componentInstance.open(given);
        await Promise.resolve();
        fixture.detectChanges();
        return given;
    };
    const row = () =>
        document.querySelector<HTMLButtonElement>(
            '[data-test-id="catalog-card-hide"]'
        );

    it('leaves the native menu where nothing can be hidden', async () => {
        let given = await opened();
        expect(given.event.defaultPrevented).toBe(false);
        expect(row()).toBeNull();

        fixture.componentRef.setInput('hiddenTitles', hiddenTitles);
        supported.set(false);
        fixture.detectChanges();
        given = await opened();
        expect(given.event.defaultPrevented).toBe(false);
        expect(row()).toBeNull();
    });

    it('opens « Masquer ce titre » at the pointer on Films and Series', async () => {
        fixture.componentRef.setInput('hiddenTitles', hiddenTitles);
        fixture.detectChanges();
        const given = await opened();

        expect(given.event.defaultPrevented).toBe(true);
        expect(row()?.textContent).toContain('WORKSPACE.CARD_MENU.HIDE_TITLE');
        // The old row's `offline` icon (lucide WifiOff), drawn by the
        // registry: without it, the icon would stay empty, silently.
        expect(
            row()?.querySelector('mat-icon')?.getAttribute('data-mat-icon-name')
        ).toBe('wifi_off');
        expect(row()?.querySelector('mat-icon svg')).not.toBeNull();
        const anchor = (fixture.nativeElement as HTMLElement).querySelector(
            '.catalog-card-menu-anchor'
        ) as HTMLElement;
        expect([anchor.style.left, anchor.style.top]).toEqual([
            '140px',
            '220px',
        ]);
    });

    // Without a zone the view renders a frame later: the menu opened on the
    // rows and the place of the card before (« Hide » alone, the anchor at
    // 0px), and the card menu e2e read them there (2 runs in 10, 19 Nov 2026).
    it('renders the card and its place before the menu opens', async () => {
        fixture.componentRef.setInput('hiddenTitles', hiddenTitles);
        fixture.detectChanges();

        fixture.componentInstance.open(request());
        await Promise.resolve();

        const rows = [
            ...document.querySelectorAll('.mat-mdc-menu-panel [data-test-id]'),
        ].map((el) => el.getAttribute('data-test-id'));
        expect(rows).toEqual(['catalog-card-open', 'catalog-card-hide']);
        const anchor = (fixture.nativeElement as HTMLElement).querySelector(
            '.catalog-card-menu-anchor'
        ) as HTMLElement;
        expect([anchor.style.left, anchor.style.top]).toEqual([
            '140px',
            '220px',
        ]);
    });

    // C83 B (Hugo, 19 Nov 2026 at 17:12): near an edge the old menu stayed at
    // the pointer and only slid up, or left, just enough to fit the window
    // (`ContextMenu.tsx:57-66`); Material turns it over, above or before the
    // pointer. jsdom lays nothing out: the pane's box is given, where Material
    // would have put it, and the anchor is read where the menu is placed again.
    // C86 A (Hugo, 19 Nov 2026 at 17:50): it stops at the old menu's margins,
    // on its real size — 20px from the right edge, 4px from the bottom.
    describe('near an edge of the window (C83 B)', () => {
        const width = window.innerWidth;
        const height = window.innerHeight;
        const size = { width: 200, height: 223 };
        let paneBox: DOMRect;
        let updatePosition: jest.SpyInstance;
        const boxAt = (left: number, top: number) =>
            ({
                left,
                top,
                right: left + size.width,
                bottom: top + size.height,
                x: left,
                y: top,
                ...size,
                toJSON: () => ({}),
            }) as DOMRect;
        const at = (x: number, y: number) => ({
            ...request(),
            clientX: x,
            clientY: y,
        });
        const anchorAt = () => {
            const anchor = (fixture.nativeElement as HTMLElement).querySelector(
                '.catalog-card-menu-anchor'
            ) as HTMLElement;
            return [anchor.style.left, anchor.style.top];
        };

        beforeEach(() => {
            const native = Element.prototype.getBoundingClientRect;
            jest.spyOn(
                Element.prototype,
                'getBoundingClientRect'
            ).mockImplementation(function (this: Element) {
                return this.classList.contains('cdk-overlay-pane')
                    ? paneBox
                    : native.call(this);
            });
            updatePosition = jest.spyOn(
                MatMenuTrigger.prototype,
                'updatePosition'
            );
            fixture.componentRef.setInput('hiddenTitles', hiddenTitles);
            fixture.detectChanges();
        });

        afterEach(() => jest.restoreAllMocks());

        it('stays at the pointer where the menu fits there', async () => {
            paneBox = boxAt(140, 220);
            await opened(at(140, 220));

            expect(anchorAt()).toEqual(['140px', '220px']);
            expect(updatePosition).not.toHaveBeenCalled();
        });

        it('slides up just enough near the bottom, on the side Material chose, and keeps its x', async () => {
            // Material put it above the pointer: its bottom at y.
            const y = height - 20;
            paneBox = boxAt(300, y - size.height);
            await opened(at(300, y));

            // Its bottom, where Material holds it, 4px from the window's
            // bottom edge (C86 A).
            expect(anchorAt()).toEqual(['300px', `${height - 4}px`]);
            expect(updatePosition).toHaveBeenCalledTimes(1);
        });

        it('slides left just enough near the right edge, and keeps its y', async () => {
            // Material put it before the pointer: its right at x.
            const x = width - 30;
            paneBox = boxAt(x - size.width, 220);
            await opened(at(x, 220));

            // Its right, where Material holds it, 20px from the edge (C86 A).
            expect(anchorAt()).toEqual([`${width - 20}px`, '220px']);
            expect(updatePosition).toHaveBeenCalledTimes(1);
        });

        it('slides up and left in the corner', async () => {
            // Material put it before and above the pointer.
            const x = width - 30;
            const y = height - 20;
            paneBox = boxAt(x - size.width, y - size.height);
            await opened(at(x, y));

            expect(anchorAt()).toEqual([`${width - 20}px`, `${height - 4}px`]);
            expect(updatePosition).toHaveBeenCalledTimes(1);
        });

        // C86 A: Material keeps no margin of its own, so a menu that just fits
        // stays at the pointer there; the old one still stopped short.
        it('stops 20px from the right edge where Material kept it at the pointer', async () => {
            const x = width - size.width - 15;
            paneBox = boxAt(x, 220);
            await opened(at(x, 220));

            expect(anchorAt()).toEqual([
                `${width - 20 - size.width}px`,
                '220px',
            ]);
            expect(updatePosition).toHaveBeenCalledTimes(1);
        });

        it('stops 4px from the bottom where Material kept it at the pointer', async () => {
            const y = height - size.height - 2;
            paneBox = boxAt(300, y);
            await opened(at(300, y));

            expect(anchorAt()).toEqual([
                '300px',
                `${height - 4 - size.height}px`,
            ]);
            expect(updatePosition).toHaveBeenCalledTimes(1);
        });

        it('leaves Material’s place where it pushed the menu', async () => {
            // A window smaller than the menu: neither side at the pointer.
            paneBox = boxAt(0, 0);
            await opened(at(500, 400));

            expect(anchorAt()).toEqual(['500px', '400px']);
            expect(updatePosition).not.toHaveBeenCalled();
        });
    });

    // C80 B (Hugo, 19 Nov 2026 at 16:25): the old `.ctxMenu` look is this
    // menu's own, through its panel's class; every other menu keeps the
    // app's (`styles.scss`, `controls.menu-panel`).
    it('marks its own panel, so only this menu takes the old look', async () => {
        fixture.componentRef.setInput('hiddenTitles', hiddenTitles);
        fixture.detectChanges();
        await opened();

        const panel = row()?.closest('.mat-mdc-menu-panel');
        expect(panel).not.toBeNull();
        expect(panel?.classList).toContain('catalog-card-menu-panel');
        expect(
            document.querySelectorAll('.catalog-card-menu-panel')
        ).toHaveLength(1);
    });

    // The mobile app, 3.31. Read in the sheets: jest drops a component's own
    // styles. The rows are those of every right-click menu (idea 34).
    it('gives each row 48px under a finger, the old 35.5px under a mouse', () => {
        const sheet = (path: string) =>
            readFileSync(resolve(process.cwd(), path), 'utf8').replace(
                /\s+/g,
                ' '
            );
        const row = (minHeight: string) =>
            `::ng-deep .cdk-overlay-pane .mat-mdc-menu-panel.#{$name} .mat-mdc-menu-item { min-height: ${minHeight};`;
        expect(
            sheet(
                'libs/portal/catalog/feature/src/lib/category-content-view/catalog-card-menu/catalog-card-menu.component.scss'
            )
        ).toContain("@include context-menu.panel('catalog-card-menu-panel');");
        const [mouse, finger] = sheet(
            'libs/ui/styles/_context-menu-panel.scss'
        ).split('@media (hover: none) and (pointer: coarse) { ');
        expect(mouse).toContain(row('0'));
        expect(finger.startsWith(row('48px'))).toBe(true);
    });

    // The toast also says where the list is (C73 B 3/3): the old one said
    // « Réglages ▸ Réseau », stale there; here it is Réglages ▸ Général.
    it('hides the card’s title, then « Annuler » shows it again', async () => {
        fixture.componentRef.setInput('hiddenTitles', hiddenTitles);
        fixture.detectChanges();
        await opened(request({ title: 'Dune', xtream_id: 11 }));
        row()?.click();

        expect(hiddenTitles.hide).toHaveBeenCalledWith({
            title: 'Dune',
            xtream_id: 11,
        });
        expect(snackBar.openFromComponent).toHaveBeenCalledWith(
            CatalogHiddenToastComponent,
            {
                data: {
                    message: 'WORKSPACE.CARD_MENU.HIDDEN',
                    name: 'Dune',
                    hint: 'WORKSPACE.CARD_MENU.HIDDEN_HINT',
                    undoLabel: 'PORTALS.MULTI_SOURCE.UNDO',
                    closeLabel: 'CLOSE',
                },
                duration: 6000,
                panelClass: ['app-toast', 'app-toast--success'],
            }
        );
        expect(hiddenTitles.unhide).not.toHaveBeenCalled();
        action.next();
        expect(hiddenTitles.unhide).toHaveBeenCalledWith(dune);
    });

    it('says nothing when the card had no name to hide', async () => {
        hiddenTitles.hide.mockReturnValue(null);
        fixture.componentRef.setInput('hiddenTitles', hiddenTitles);
        fixture.detectChanges();
        await opened(request({ title: '  ' }));
        row()?.click();

        expect(snackBar.openFromComponent).not.toHaveBeenCalled();
    });

    // C75 A (Hugo, 19 Nov 2026 at 14:29): the old card's other rows, in its
    // order (`films.md` § 3.2, `MediaCard.tsx:138-265`) — « Ouvrir la
    // fiche », the favourites, then on a film « Marquer comme vu », « Copier
    // le lien du flux » and « Télécharger », « Masquer ce titre » last. Each
    // row calls what the page already does; the menu itself does nothing.
    describe('the old card’s rows (C75 A)', () => {
        const ids = signal<ReadonlySet<string> | null>(new Set(['11']));
        const favorites = {
            ids,
            toggle: jest.fn(),
        } satisfies PortalCatalogGridFavorites;
        const films = signal(true);
        const canDownload = signal(true);
        const watched = signal(false);
        const canToggle = signal(true);
        const actions = {
            supported: films,
            canDownload,
            isWatched: jest.fn(() => watched()),
            canToggleWatched: jest.fn(() => canToggle()),
            toggleWatched: jest.fn(async () => true),
            prepareLink: jest.fn(),
            copyLink: jest.fn(async () => true),
        } satisfies PortalCatalogCardActions;
        const dune = { title: 'Dune', xtream_id: 11 };
        const rows = () =>
            Array.from(
                document.querySelectorAll<HTMLButtonElement>(
                    '[data-test-id^="catalog-card-"]'
                )
            );
        const rowOf = (name: string) =>
            document.querySelector<HTMLButtonElement>(
                `[data-test-id="catalog-card-${name}"]`
            );
        const iconOf = (button: HTMLElement | null) =>
            button
                ?.querySelector('mat-icon')
                ?.getAttribute('data-mat-icon-name');
        const labelOf = (button: HTMLElement | null) =>
            button
                ?.querySelector('.mat-mdc-menu-item-text')
                ?.textContent?.trim();

        beforeEach(() => {
            ids.set(new Set(['11']));
            films.set(true);
            canDownload.set(true);
            watched.set(false);
            canToggle.set(true);
            favorites.toggle.mockReset();
            actions.isWatched.mockClear();
            actions.canToggleWatched.mockClear();
            actions.toggleWatched.mockClear();
            actions.prepareLink.mockClear();
            actions.copyLink.mockClear();
            fixture.componentRef.setInput('hiddenTitles', hiddenTitles);
            fixture.componentRef.setInput('favorites', favorites);
            fixture.componentRef.setInput('actions', actions);
            fixture.detectChanges();
        });

        it('offers the six rows of the old film card, in its order, with its icons', async () => {
            await opened(request(dune));

            expect(rows().map((row) => row.dataset['testId'])).toEqual([
                'catalog-card-open',
                'catalog-card-favorite',
                'catalog-card-watched',
                'catalog-card-copy-link',
                'catalog-card-download',
                'catalog-card-hide',
            ]);
            // Lucide's ChevronRight, Star, Check, ExternalLink, Download and
            // WifiOff, in Material's names.
            expect(rows().map(iconOf)).toEqual([
                'chevron_right',
                'star_border',
                'check',
                'open_in_new',
                'download',
                'wifi_off',
            ]);
            expect(rows().map(labelOf)).toEqual([
                'WORKSPACE.CARD_MENU.OPEN',
                'WORKSPACE.CARD_MENU.REMOVE_FAVORITE',
                'WORKSPACE.CARD_MENU.MARK_WATCHED',
                'WORKSPACE.CARD_MENU.COPY_LINK',
                'WORKSPACE.CARD_MENU.DOWNLOAD',
                'WORKSPACE.CARD_MENU.HIDE_TITLE',
            ]);
            expect(actions.isWatched).toHaveBeenCalledWith(dune);
            expect(rows().some((row) => row.disabled)).toBe(false);
        });

        it('follows the card: its favourite, its watched state, and what can change now', async () => {
            ids.set(new Set(['12']));
            watched.set(true);
            await opened(request(dune));
            expect(labelOf(rowOf('favorite'))).toBe(
                'WORKSPACE.CARD_MENU.ADD_FAVORITE'
            );
            expect(labelOf(rowOf('watched'))).toBe(
                'WORKSPACE.CARD_MENU.MARK_UNWATCHED'
            );
            // The old « Marquer comme non vu »: lucide's CircleCheck.
            expect(iconOf(rowOf('watched'))).toBe('check_circle_outline');

            // Favourites not read yet, a watched state not known yet (or a
            // player writing it), downloads only in the desktop app.
            ids.set(null);
            canToggle.set(false);
            canDownload.set(false);
            fixture.detectChanges();
            expect(rowOf('favorite')?.disabled).toBe(true);
            expect(rowOf('watched')?.disabled).toBe(true);
            expect(rowOf('download')).toBeNull();
            expect(rowOf('copy-link')).not.toBeNull();
        });

        it('keeps « Ouvrir la fiche », the favourites and « Masquer ce titre » on a series', async () => {
            films.set(false);
            await opened(request({ title: 'Dark', xtream_id: 30 }));

            expect(rows().map((row) => row.dataset['testId'])).toEqual([
                'catalog-card-open',
                'catalog-card-favorite',
                'catalog-card-hide',
            ]);
        });

        it('offers only « Ouvrir la fiche » and « Masquer ce titre » where the page gives nothing else', async () => {
            fixture.componentRef.setInput('favorites', null);
            fixture.componentRef.setInput('actions', null);
            fixture.detectChanges();
            await opened(request(dune));

            expect(rows().map((row) => row.dataset['testId'])).toEqual([
                'catalog-card-open',
                'catalog-card-hide',
            ]);
        });

        // Idea 122 (Hugo, 22 Dec 2026): his own lists, on the phone too.
        it('adds the lists of the title right after its favourite, where the page has them', async () => {
            const listed = signal<ReadonlySet<string> | null>(new Set());
            const titleLists = {
                ids: listed,
                mark: jest.fn(),
                choose: jest.fn(),
            } satisfies PortalCatalogTitleLists;
            fixture.componentRef.setInput('titleLists', titleLists);
            fixture.detectChanges();
            await opened(request(dune));

            expect(
                rows()
                    .slice(0, 4)
                    .map((row) => row.dataset['testId'])
            ).toEqual([
                'catalog-card-open',
                'catalog-card-favorite',
                'catalog-card-lists',
                'catalog-card-watched',
            ]);
            expect(iconOf(rowOf('lists'))).toBe('bookmark_border');
            expect(labelOf(rowOf('lists'))).toBe('TITLE_LISTS.ADD');

            listed.set(new Set(['11']));
            fixture.detectChanges();
            expect(labelOf(rowOf('lists'))).toBe('TITLE_LISTS.CHANGE_LISTS');
            rowOf('lists')?.click();
            // The menu opens the choice: only the bookmark adds at one click.
            expect(titleLists.choose.mock.calls).toEqual([[dune]]);
            expect(titleLists.mark).not.toHaveBeenCalled();
            expect(favorites.toggle).not.toHaveBeenCalled();
        });

        it('hands each row to what the page already does, with the card', async () => {
            const opens: unknown[] = [];
            const downloads: unknown[] = [];
            fixture.componentInstance.opened.subscribe((item) =>
                opens.push(item)
            );
            fixture.componentInstance.downloadRequested.subscribe((item) =>
                downloads.push(item)
            );

            await opened(request(dune));
            // What the link needs is asked for before any row is clicked.
            expect(actions.prepareLink).toHaveBeenCalledWith(dune);
            rowOf('open')?.click();
            expect(opens).toEqual([dune]);

            await opened(request(dune));
            rowOf('favorite')?.click();
            expect(favorites.toggle).toHaveBeenCalledWith(dune);

            await opened(request(dune));
            rowOf('watched')?.click();
            expect(actions.toggleWatched).toHaveBeenCalledWith(dune);

            await opened(request(dune));
            rowOf('copy-link')?.click();
            expect(actions.copyLink).toHaveBeenCalledWith(dune);

            await opened(request(dune));
            rowOf('download')?.click();
            expect(downloads).toEqual([dune]);

            // Nothing hidden, nothing else called along the way.
            expect(hiddenTitles.hide).not.toHaveBeenCalled();
            expect(opens).toHaveLength(1);
            expect(favorites.toggle).toHaveBeenCalledTimes(1);
        });
    });
});
