import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    CATALOG_LIST_SEARCH,
    type CatalogShowcaseCommand,
    CatalogShowcaseLayoutService,
    type PortalChannelSortMode,
} from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';
import type { CoverSize, Settings } from '@iptvnator/shared/interfaces';
import { LiveShowcaseToolbarComponent } from './live-showcase-toolbar.component';
import type { LiveTilesView } from './live-tiles-view';

/**
 * T12 D4: the old Aurora's Direct toolbar (`notes/ecrans-ancien/direct.md`
 * § 6) — « Rafraîchir », « Catégories », « N résultat(s) » at the far right,
 * each on what IPTVnator already has, lent by the workspace.
 */
@Component({
    imports: [LiveShowcaseToolbarComponent],
    template: `<app-live-showcase-toolbar
        [count]="count()"
        [sortMode]="sort()"
        (sortModeChange)="changes.push($event)"
        [view]="view()"
        (viewChange)="viewChanges.push($event)"
        [searchField]="field()"
        [refreshCommand]="refresh()"
        [refreshHint]="hint()"
        [categoriesCommand]="categories()"
    />`,
})
class HostComponent {
    readonly count = signal(20979);
    readonly sort = signal<PortalChannelSortMode>('server');
    readonly changes: PortalChannelSortMode[] = [];
    readonly view = signal<LiveTilesView>('grid');
    readonly viewChanges: LiveTilesView[] = [];
    readonly field = signal(true);
    readonly refresh = signal<CatalogShowcaseCommand | undefined>(undefined);
    readonly hint = signal('WORKSPACE.SHOWCASE_TOOLBAR.REFRESH_TOOLTIP');
    readonly categories = signal<CatalogShowcaseCommand | null | undefined>(
        undefined
    );
}

describe('LiveShowcaseToolbarComponent', () => {
    let fixture: ComponentFixture<HostComponent>;
    let layout: CatalogShowcaseLayoutService;
    // The shell's list search (C70 A): the field's term and its keystrokes.
    const listSearch = { query: signal('bein'), input: jest.fn() };
    // IPTVnator's cover-size setting, the one Settings shows.
    const coverSize = signal<CoverSize | undefined>('small');
    const updateSettings = jest.fn(async (patch: Partial<Settings>) => {
        coverSize.set(patch.coverSize);
    });

    const element = (testId: string): HTMLElement =>
        fixture.nativeElement.querySelector(`[data-test-id="${testId}"]`);
    const button = (testId: string) => element(testId) as HTMLButtonElement;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot(), HostComponent],
            providers: [
                { provide: CATALOG_LIST_SEARCH, useValue: listSearch },
                {
                    provide: SettingsStore,
                    useValue: { coverSize, updateSettings },
                },
            ],
        }).compileComponents();
        listSearch.input.mockClear();
        coverSize.set('small');
        updateSettings.mockClear();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            WORKSPACE: {
                SHOWCASE_TOOLBAR: {
                    REFRESH: 'Rafraîchir',
                    REFRESHING: 'Maj…',
                    CATEGORIES: 'Catégories',
                    CATEGORIES_SHOWN: 'Catégories ({{count}})',
                    RESULTS: '{{count}} résultat(s)',
                    SEARCH_LIST: 'Rechercher dans cette liste…',
                    SORT: 'Ordre de tri',
                    VIEW_GRID: 'Vue grille',
                    VIEW_LIST: 'Vue liste',
                    SIZES: 'Taille des vignettes',
                    SIZE_XSMALL: 'Vignettes très petites',
                    SIZE_SMALL: 'Vignettes petites',
                    SIZE_MEDIUM: 'Vignettes moyennes',
                    SIZE_LARGE: 'Vignettes grandes',
                },
                SORT_SELECT: {
                    CHANNEL_NUMBER: 'Numéro de chaîne',
                    NAME_ASC: 'Nom (A→Z)',
                    NAME_DESC: 'Nom (Z→A)',
                },
            },
        });
        translate.use('fr');
        layout = TestBed.inject(CatalogShowcaseLayoutService);
        fixture = TestBed.createComponent(HostComponent);
    });

    it('writes the old « 20 979 résultat(s) », grouped as the language does', () => {
        fixture.detectChanges();

        expect(element('live-result-count').textContent?.trim()).toBe(
            `${new Intl.NumberFormat('fr').format(20979)} résultat(s)`
        );

        fixture.componentInstance.count.set(3);
        fixture.detectChanges();
        expect(element('live-result-count').textContent?.trim()).toBe(
            '3 résultat(s)'
        );
    });

    // C70 A (Hugo, 18 Nov 2026 at 20:05; direct.md:363-364): the old
    // Direct's field heads its toolbar and filters the channels in place.
    it('starts with the old « Rechercher dans cette liste… », which filters the channels', () => {
        fixture.detectChanges();

        const toolbar: HTMLElement = fixture.nativeElement.querySelector(
            'app-live-showcase-toolbar'
        );
        expect(toolbar.firstElementChild?.tagName.toLowerCase()).toBe(
            'app-live-list-search'
        );
        const field = element('catalog-list-search') as HTMLInputElement;
        expect(field.value).toBe('bein');
        expect(field.placeholder).toBe('Rechercher dans cette liste…');
        expect(field.getAttribute('aria-label')).toBe(
            'Rechercher dans cette liste…'
        );

        field.value = 'canal';
        field.dispatchEvent(new Event('input'));
        expect(listSearch.input).toHaveBeenCalledWith('canal');
    });

    // C64 A (Hugo, 18 Nov 2026 at 12:55; capture 125224.png): the old sort
    // list after the field, « Numéro de chaîne » chosen, the grid's and the
    // list's one sort.
    it('offers the old « Numéro de chaîne / Nom (A→Z) / Nom (Z→A) » after the field', () => {
        fixture.detectChanges();

        const select = element('live-sort-select') as HTMLSelectElement;
        expect(select.previousElementSibling?.tagName.toLowerCase()).toBe(
            'app-live-list-search'
        );
        expect(select.nextElementSibling?.getAttribute('data-test-id')).toBe(
            'live-refresh'
        );
        expect(select.getAttribute('aria-label')).toBe('Ordre de tri');
        expect(
            Array.from(select.options).map((option) => [
                option.value,
                option.textContent?.trim(),
            ])
        ).toEqual([
            ['server', 'Numéro de chaîne'],
            ['name-asc', 'Nom (A→Z)'],
            ['name-desc', 'Nom (Z→A)'],
        ]);
        expect(select.value).toBe('server');

        fixture.componentInstance.sort.set('name-desc');
        fixture.detectChanges();
        expect(select.value).toBe('name-desc');
    });

    it('sends the sort chosen, never the one already on', () => {
        fixture.detectChanges();
        const select = element('live-sort-select') as HTMLSelectElement;

        select.value = 'name-asc';
        select.dispatchEvent(new Event('change'));
        expect(fixture.componentInstance.changes).toEqual(['name-asc']);

        select.value = 'server';
        select.dispatchEvent(new Event('change'));
        expect(fixture.componentInstance.changes).toEqual(['name-asc']);
    });

    it('keeps both buttons, disabled, while the workspace lends nothing', () => {
        fixture.detectChanges();

        expect(button('live-refresh').disabled).toBe(true);
        expect(button('live-manage-categories').disabled).toBe(true);
    });

    it('refreshes the playlist, « Maj… » and its icon turning while it runs', () => {
        const run = jest.fn();
        const busy = signal(false);
        const giveBack = layout.lend('refresh', {
            run,
            enabled: signal(true),
            busy,
        });
        fixture.detectChanges();

        const refresh = button('live-refresh');
        // The label, without the icon's ligature.
        const label = () => refresh.querySelector('span')?.textContent?.trim();
        expect(refresh.disabled).toBe(false);
        expect(label()).toBe('Rafraîchir');
        refresh.click();
        expect(run).toHaveBeenCalledTimes(1);

        busy.set(true);
        fixture.detectChanges();
        expect(label()).toBe('Maj…');
        expect(refresh.classList).toContain('is-busy');
        expect(refresh.getAttribute('aria-busy')).toBe('true');
        expect(refresh.disabled).toBe(true);

        giveBack();
        fixture.detectChanges();
        expect(refresh.disabled).toBe(true);
    });

    it("opens the categories' manage dialog the workspace lends", () => {
        const run = jest.fn();
        const enabled = signal(true);
        layout.lend('manageCategories', { run, enabled });
        fixture.detectChanges();

        button('live-manage-categories').click();
        expect(run).toHaveBeenCalledTimes(1);

        enabled.set(false);
        fixture.detectChanges();
        expect(button('live-manage-categories').disabled).toBe(true);
    });

    // C69 A (Hugo, 18 Nov 2026 at 14:00; direct.md:370-371): the old
    // « Catégories (N) », lit while some are masked — 0 when all are.
    it('reads « Catégories (N) », lit, while the column masks some', () => {
        const count = signal<number | null>(null);
        layout.lend('manageCategories', {
            run: jest.fn(),
            enabled: signal(true),
            count,
        });
        fixture.detectChanges();
        const categories = button('live-manage-categories');
        const label = () =>
            categories.querySelector('span')?.textContent?.trim();
        expect(label()).toBe('Catégories');
        expect(categories.classList).not.toContain('is-on');

        count.set(38);
        fixture.detectChanges();
        expect(label()).toBe('Catégories (38)');
        expect(categories.classList).toContain('is-on');

        count.set(0);
        fixture.detectChanges();
        expect(label()).toBe('Catégories (0)');
        expect(categories.classList).toContain('is-on');
    });

    // direct.md § 6 point 5 (`:372-374`): after « Catégories », the old
    // « Vue grille / Vue liste » pill, the tiles chosen by default.
    it('puts the old « Vue grille / Vue liste » pill after « Catégories »', () => {
        fixture.detectChanges();

        const pill = element('live-view-toggle');
        expect(pill.getAttribute('role')).toBe('group');
        expect(pill.classList).toContain('catalog-toolbar__views');
        expect(pill.previousElementSibling?.getAttribute('data-test-id')).toBe(
            'live-manage-categories'
        );
        const grid = button('live-view-grid');
        const list = button('live-view-list');
        expect(grid.getAttribute('aria-label')).toBe('Vue grille');
        expect(list.getAttribute('aria-label')).toBe('Vue liste');
        expect(grid.querySelector('mat-icon')?.getAttribute('svgicon')).toBe(
            'movie'
        );
        expect(list.querySelector('mat-icon')?.getAttribute('svgicon')).toBe(
            'playlist_play'
        );
        expect(grid.classList).toContain('is-on');
        expect(grid.getAttribute('aria-pressed')).toBe('true');
        expect(list.classList).not.toContain('is-on');
        expect(list.getAttribute('aria-pressed')).toBe('false');

        fixture.componentInstance.view.set('list');
        fixture.detectChanges();
        expect(button('live-view-list').classList).toContain('is-on');
        expect(button('live-view-grid').getAttribute('aria-pressed')).toBe(
            'false'
        );
    });

    it('sends the view chosen, never the one already on', () => {
        fixture.detectChanges();

        button('live-view-grid').click();
        expect(fixture.componentInstance.viewChanges).toEqual([]);
        button('live-view-list').click();
        expect(fixture.componentInstance.viewChanges).toEqual(['list']);
    });

    // direct.md § 6 point 6 (`:375-379`): on the tiles only, the old size
    // pill — four little covers, 8 × 5 to 16 × 11 px —, the setting's size lit.
    it('shows the four sizes on the tiles only, the setting’s own lit; a click saves it', async () => {
        fixture.detectChanges();

        const sizes = element('live-size-toggle');
        expect(sizes.previousElementSibling?.getAttribute('data-test-id')).toBe(
            'live-view-toggle'
        );
        expect(sizes.getAttribute('aria-label')).toBe('Taille des vignettes');
        expect(sizes.classList).toContain('catalog-toolbar__sizes');
        const buttons = Array.from(
            sizes.querySelectorAll<HTMLButtonElement>('button')
        );
        expect(
            buttons.map((size) => [
                size.getAttribute('data-test-id'),
                size.getAttribute('aria-label'),
                size.getAttribute('aria-pressed'),
            ])
        ).toEqual([
            ['live-size-xsmall', 'Vignettes très petites', 'false'],
            ['live-size-small', 'Vignettes petites', 'true'],
            ['live-size-medium', 'Vignettes moyennes', 'false'],
            ['live-size-large', 'Vignettes grandes', 'false'],
        ]);
        expect(
            buttons.map((size) => {
                const cover = size.querySelector<HTMLElement>(
                    '.catalog-toolbar__cover'
                );
                return [cover?.style.height, cover?.style.width];
            })
        ).toEqual([
            ['8px', '5px'],
            ['11px', '7px'],
            ['13px', '9px'],
            ['16px', '11px'],
        ]);

        button('live-size-large').click();
        expect(updateSettings).toHaveBeenCalledWith({ coverSize: 'large' });
        await Promise.resolve();
        fixture.detectChanges();
        expect(button('live-size-large').classList).toContain('is-on');
        expect(button('live-size-small').classList).not.toContain('is-on');

        fixture.componentInstance.view.set('list');
        fixture.detectChanges();
        expect(element('live-size-toggle')).toBeNull();
    });

    // Hugo, 18 Dec 2026 at 23:19: the channels that do not answer are no
    // longer hidden — after the sizes comes the count.
    it('draws nothing between the sizes and the count, in both views', () => {
        fixture.detectChanges();
        const buttons = () =>
            Array.from(
                (
                    fixture.nativeElement as HTMLElement
                ).querySelectorAll<HTMLElement>('[data-test-id]')
            ).map((one) => one.dataset['testId']);
        expect(buttons().at(-1)).toBe('live-result-count');
        expect(buttons().at(-2)).toMatch(/^live-size-/);

        fixture.componentInstance.view.set('list');
        fixture.detectChanges();
        expect(buttons().at(-1)).toBe('live-result-count');
        expect(buttons()).not.toContain('live-hide-muted');
    });

    // The Direct of a Stalker portal (19 Dec 2026): its own channels to read
    // again, the bar's search for a field, no masked categories.
    it('runs the page’s own commands where it has some, not the shell’s', () => {
        const lent = { run: jest.fn(), enabled: signal(true) };
        const own = {
            run: jest.fn(),
            enabled: signal(true),
            busy: signal(false),
        };
        layout.lend('refresh', lent);
        layout.lend('manageCategories', lent);
        fixture.componentInstance.refresh.set(own);
        fixture.componentInstance.categories.set(null);
        fixture.componentInstance.field.set(false);
        fixture.detectChanges();

        expect(element('live-manage-categories')).toBeNull();
        expect(element('catalog-list-search')).toBeNull();
        button('live-refresh').click();
        expect(own.run).toHaveBeenCalledTimes(1);
        expect(lent.run).not.toHaveBeenCalled();

        own.busy.set(true);
        fixture.detectChanges();
        expect(button('live-refresh').disabled).toBe(true);
        expect(button('live-refresh').textContent).toContain('Maj…');
        button('live-refresh').click();
        expect(own.run).toHaveBeenCalledTimes(1);

        // The shell's again without them.
        fixture.componentInstance.refresh.set(undefined);
        fixture.componentInstance.categories.set(undefined);
        fixture.detectChanges();
        button('live-refresh').click();
        button('live-manage-categories').click();
        expect(lent.run).toHaveBeenCalledTimes(2);
    });
});
