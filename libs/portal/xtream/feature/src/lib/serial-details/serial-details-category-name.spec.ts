import { type WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
    type DbCategoryType,
    XTREAM_DATA_SOURCE,
    type XtreamCategoryFromDb,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { SerialDetailsComponent } from './serial-details.component';
import {
    configureSerialDetailsTestBed,
    createSerialDetailsStubs,
    resetSerialDetailsStubs,
} from './serial-details.harness';

/**
 * 3R-FICHE-NOM-CATEGORIE (Hugo, 6 Dec 2026, 23:40 and 23:46): a series'
 * sheet names ITS category under the title, wherever it opened from —
 * never the one the menu last chose.
 */
describe('SerialDetailsComponent — the series names its own category', () => {
    let fixture: ComponentFixture<SerialDetailsComponent>;
    const stubs = createSerialDetailsStubs();
    const getAllCategories = jest.fn<
        Promise<XtreamCategoryFromDb[]>,
        [string, DbCategoryType]
    >();

    /** The bench's series (`serial-details.harness.ts`), in category `id`. */
    function seriesIn(categoryId: string): unknown {
        resetSerialDetailsStubs(stubs);
        const series = stubs.selectedItem() as {
            readonly info: Record<string, unknown>;
        };
        return { ...series, info: { ...series.info, category_id: categoryId } };
    }

    /** The address without a category, as « Nouveautés » opens a sheet. */
    const openedWithoutCategory = () =>
        stubs.routeParams.next({ serialId: '103' } as {
            categoryId: string;
            serialId: string;
        });

    async function setup(series: unknown, sqlite = false): Promise<void> {
        stubs.selectedItem.set(series);
        await configureSerialDetailsTestBed(stubs, [
            {
                provide: RuntimeCapabilitiesService,
                useValue: { supportsXtreamSqliteDataSource: sqlite },
            },
            { provide: XTREAM_DATA_SOURCE, useValue: { getAllCategories } },
        ]);
        const store = TestBed.inject(XtreamStore) as unknown as {
            readonly serialCategories: WritableSignal<unknown[]>;
        };
        store.serialCategories.set([
            { category_id: '3', category_name: 'Drame [FR]' },
            { category_id: '7', category_name: 'Kids' },
            { category_id: '30', category_name: 'SÉRIES | QC' },
            { category_id: '31', category_name: 'SÉRIES | Comédie' },
        ]);
        fixture = TestBed.createComponent(SerialDetailsComponent);
        await settle();
    }

    /** Change detection, the store's work, then one more round. */
    async function settle(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        await new Promise((done) => setTimeout(done, 0));
        fixture.detectChanges();
    }

    const findCategoryLine = (): HTMLElement | null =>
        fixture.nativeElement.querySelector('[data-test-id="detail-category"]');
    const findLanguageChip = (): HTMLElement | null =>
        fixture.nativeElement.querySelector('[data-test-id="detail-language"]');

    beforeEach(() => {
        getAllCategories.mockReset().mockResolvedValue([]);
    });

    afterEach(() => {
        fixture?.destroy();
        TestBed.resetTestingModule();
    });

    it('shows its category under the title with no category chosen (as from « Nouveautés »)', async () => {
        const series = seriesIn('3');
        openedWithoutCategory();
        await setup(series);

        const categoryLine = findCategoryLine() as HTMLElement;
        expect(categoryLine).not.toBeNull();
        expect(categoryLine.textContent).toContain('Drame [FR]');
        // « Séries › Drame [FR] »: the bar's « Séries », then the name.
        expect(categoryLine.textContent).toContain(
            'WORKSPACE.SHELL.BAR.SERIES'
        );
        expect(categoryLine.textContent).not.toContain('Kids');
        expect(categoryLine.closest('.details__tags')).not.toBeNull();
        expect(fixture.nativeElement.textContent).not.toContain('undefined');
    });

    it('shows nothing for a category no list knows', async () => {
        const series = seriesIn('999');
        openedWithoutCategory();
        await setup(series);

        const categoryLine = findCategoryLine();
        expect(categoryLine).toBeNull();
        expect(fixture.nativeElement.textContent).not.toContain('undefined');
    });

    it("names the series' own category, not the one the address keeps", async () => {
        const series = seriesIn('3');
        stubs.routeParams.next({ categoryId: '7', serialId: '103' });
        await setup(series);

        expect(findCategoryLine()?.textContent).toContain('Drame [FR]');
        expect(findCategoryLine()?.textContent).not.toContain('Kids');
    });

    it('names a hidden category from the base under Electron', async () => {
        getAllCategories.mockResolvedValue([
            {
                id: 40,
                name: 'Telenovelas [ES]',
                playlist_id: 'xtream-1',
                type: 'series',
                xtream_id: 44,
                hidden: true,
            },
        ]);
        const series = seriesIn('44');
        openedWithoutCategory();
        await setup(series, true);

        expect(findCategoryLine()?.textContent).toContain('Telenovelas [ES]');
        expect(getAllCategories).toHaveBeenCalledTimes(1);
        expect(getAllCategories).toHaveBeenCalledWith('xtream-1', 'series');
    });

    /**
     * 3R-FICHE-PUCE-LANGUE-CATEGORIE (Hugo, 7 Dec 2026, 03:14: « 7. Oui »):
     * a series without a tag wears the language of ITS category — the one
     * the line names; a name without a language gives no chip, never the
     * address's —, the address's category only while its own name is not
     * found.
     */
    describe('the language chip', () => {
        /** The bench's series without a category of its own. */
        function seriesWithoutCategory(): unknown {
            resetSerialDetailsStubs(stubs);
            const series = stubs.selectedItem() as {
                readonly info: Record<string, unknown>;
            };
            const info = { ...series.info };
            delete info['category_id'];
            return { ...series, info };
        }

        it('follows its own category with no category chosen (as from « Nouveautés »)', async () => {
            const series = seriesIn('30');
            openedWithoutCategory();
            await setup(series);

            expect(findLanguageChip()?.textContent?.trim()).toBe('Québec');
        });

        it('follows its own category, not another one the address keeps', async () => {
            const series = seriesIn('30');
            stubs.routeParams.next({ categoryId: '31', serialId: '103' });
            await setup(series);

            expect(findLanguageChip()?.textContent?.trim()).toBe('Québec');
        });

        it('shows none when its own category names no language, whatever the address names', async () => {
            const series = seriesIn('31');
            stubs.routeParams.next({ categoryId: '30', serialId: '103' });
            await setup(series);

            expect(findCategoryLine()?.textContent).toContain(
                'SÉRIES | Comédie'
            );
            expect(findLanguageChip()).toBeNull();
        });

        it("falls back on the address's category for a series without one", async () => {
            const series = seriesWithoutCategory();
            stubs.routeParams.next({ categoryId: '30', serialId: '103' });
            await setup(series);

            expect(findLanguageChip()?.textContent?.trim()).toBe('Québec');
            expect(findCategoryLine()).toBeNull();
        });

        it("falls back on the address's category when no list knows its own", async () => {
            const series = seriesIn('999');
            stubs.routeParams.next({ categoryId: '30', serialId: '103' });
            await setup(series);

            expect(findCategoryLine()).toBeNull();
            expect(findLanguageChip()?.textContent?.trim()).toBe('Québec');
        });

        it("falls back on the address's category when the base cannot be read under Electron", async () => {
            getAllCategories.mockRejectedValue(new Error('base fermée'));
            const series = seriesIn('444');
            stubs.routeParams.next({ categoryId: '30', serialId: '103' });
            await setup(series, true);

            expect(findCategoryLine()).toBeNull();
            expect(findLanguageChip()?.textContent?.trim()).toBe('Québec');
            expect(getAllCategories).toHaveBeenCalledTimes(1);
            expect(getAllCategories).toHaveBeenCalledWith('xtream-1', 'series');
        });

        it('drops the chip when a similar series without a language opens in its place', async () => {
            const series = seriesIn('30');
            stubs.routeParams.next({ categoryId: '30', serialId: '103' });
            await setup(series);
            expect(findLanguageChip()?.textContent?.trim()).toBe('Québec');

            // The address stays on the first series' category on purpose: only
            // the series shown can then name the chip (the rail itself goes to
            // the next series' own category).
            const shown = series as { readonly info: Record<string, unknown> };
            stubs.routeParams.next({ categoryId: '30', serialId: '104' });
            stubs.selectedItem.set({
                ...shown,
                series_id: 104,
                info: { ...shown.info, name: 'Series Two', category_id: '31' },
            });
            await settle();

            expect(findCategoryLine()?.textContent).toContain(
                'SÉRIES | Comédie'
            );
            expect(findLanguageChip()).toBeNull();
        });

        it('takes the language of the next series when a similar one opens in its place', async () => {
            const series = seriesIn('31');
            stubs.routeParams.next({ categoryId: '31', serialId: '103' });
            await setup(series);
            expect(findLanguageChip()).toBeNull();

            const shown = series as { readonly info: Record<string, unknown> };
            stubs.routeParams.next({ categoryId: '31', serialId: '104' });
            stubs.selectedItem.set({
                ...shown,
                series_id: 104,
                info: { ...shown.info, name: 'Series Two', category_id: '30' },
            });
            await settle();

            expect(findCategoryLine()?.textContent).toContain('SÉRIES | QC');
            expect(findLanguageChip()?.textContent?.trim()).toBe('Québec');
        });

        it('names a hidden category under Electron, for the chip and the line, with one read', async () => {
            getAllCategories.mockResolvedValue([
                {
                    id: 50,
                    name: 'SÉRIES | QC',
                    playlist_id: 'xtream-1',
                    type: 'series',
                    xtream_id: 444,
                    hidden: true,
                },
            ]);
            const series = seriesIn('444');
            openedWithoutCategory();
            await setup(series, true);

            expect(findLanguageChip()?.textContent?.trim()).toBe('Québec');
            expect(findCategoryLine()?.textContent).toContain('SÉRIES | QC');
            expect(getAllCategories).toHaveBeenCalledTimes(1);
            expect(getAllCategories).toHaveBeenCalledWith('xtream-1', 'series');
        });
    });
});
