import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
    type DbCategoryType,
    XTREAM_DATA_SOURCE,
    type XtreamCategoryFromDb,
} from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import type {
    XtreamCategory,
    XtreamVodDetails,
} from '@iptvnator/shared/interfaces';
import { VodDetailsRouteComponent } from './vod-details-route.component';
import {
    configureVodDetailsRouteTestBed,
    createVodDetailsRouteStubs,
    resetVodDetailsRouteStubs,
    silenceRouteLogging,
} from './vod-details-route.harness';

/**
 * 3R-FICHE-NOM-CATEGORIE (Hugo, 6 Dec 2026, 23:40: « quand je vais sur
 * nouveaute et que je clique sur une fiche comment je sais quel categorie
 * elle fait partis? »): the film's sheet names ITS category under the
 * title, wherever it opened from — never the one the menu last chose.
 */
describe('VodDetailsRouteComponent — the film names its own category', () => {
    let fixture: ComponentFixture<VodDetailsRouteComponent>;
    let restoreLogging: (() => void) | undefined;
    const stubs = createVodDetailsRouteStubs();
    const getAllCategories = jest.fn<
        Promise<XtreamCategoryFromDb[]>,
        [string, DbCategoryType]
    >();

    /** The store's lists hold the API's shape in these benches. */
    const category = (id: string, name: string): XtreamCategory => ({
        category_id: id,
        category_name: name,
        parent_id: 0,
    });
    /** Electron and the PWA keep `{ id, name, xtream_id }` (the base's). */
    const storedCategory = (
        id: number,
        xtreamId: number,
        name: string,
        hidden = false
    ): XtreamCategoryFromDb => ({
        id,
        name,
        playlist_id: 'playlist-1',
        type: 'movies',
        xtream_id: xtreamId,
        hidden,
    });
    const film = (streamId: number, categoryId?: string) =>
        ({
            info: {
                name: `Film ${streamId}`,
                plot: 'Un film.',
                genre: 'Action',
            },
            movie_data: {
                stream_id: streamId,
                name: `Film ${streamId}`,
                ...(categoryId === undefined
                    ? {}
                    : { category_id: categoryId }),
            },
        }) as unknown as XtreamVodDetails;
    /** The address without a category, as « Nouveautés » opens a sheet. */
    const openedWithoutCategory = (vodId: string) =>
        stubs.routeParams.next({ vodId } as {
            vodId: string;
            categoryId: string;
        });

    async function setup(sqlite = false): Promise<void> {
        await configureVodDetailsRouteTestBed(stubs, [
            {
                provide: RuntimeCapabilitiesService,
                useValue: { supportsXtreamSqliteDataSource: sqlite },
            },
            { provide: XTREAM_DATA_SOURCE, useValue: { getAllCategories } },
        ]);
        fixture = TestBed.createComponent(VodDetailsRouteComponent);
    }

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
        restoreLogging = silenceRouteLogging();
        resetVodDetailsRouteStubs(stubs);
        getAllCategories.mockReset().mockResolvedValue([]);
        openedWithoutCategory('650020');
        stubs.currentPlaylist.set({ id: 'playlist-1' });
        stubs.vodCategoriesPlaylistId.set('playlist-1');
        stubs.vodCategories.set([
            category('235', 'Action [FR]'),
            category('7', 'Kids'),
            category('40', 'VOD | QC | Films'),
            category('41', 'VOD | Action'),
        ]);
    });

    afterEach(() => {
        fixture?.destroy();
        restoreLogging?.();
        TestBed.resetTestingModule();
    });

    it('shows its category under the title with no category chosen (as from « Nouveautés »)', async () => {
        await setup();
        stubs.selectedItem.set(film(650020, '235'));
        await settle();

        const categoryLine = findCategoryLine() as HTMLElement;
        expect(categoryLine).not.toBeNull();
        expect(categoryLine.textContent).toContain('Action [FR]');
        // « Films › Action [FR] »: the bar's « Films », then the name.
        expect(categoryLine.textContent).toContain(
            'WORKSPACE.SHELL.BAR.MOVIES'
        );
        expect(categoryLine.textContent).not.toContain('Kids');
        // Under the title, among its small facts (the tags' slot).
        expect(categoryLine.closest('.details__tags')).not.toBeNull();
        expect(fixture.nativeElement.textContent).not.toContain('undefined');
    });

    it('shows nothing for a category no list knows', async () => {
        await setup();
        stubs.selectedItem.set(film(650020, '999'));
        await settle();

        const categoryLine = findCategoryLine();
        expect(categoryLine).toBeNull();
        expect(fixture.nativeElement.textContent).not.toContain('undefined');
    });

    it('shows nothing for a film without a category', async () => {
        await setup();
        stubs.selectedItem.set(film(650020));
        await settle();

        const categoryLine = findCategoryLine();
        expect(categoryLine).toBeNull();
        expect(fixture.nativeElement.textContent).not.toContain('undefined');
    });

    it("names the film's own category, not the one the address keeps", async () => {
        // The address keeps another category (7) on purpose: only the film's
        // own category (235) may be named.
        stubs.routeParams.next({ vodId: '650020', categoryId: '7' });
        await setup();
        stubs.selectedItem.set(film(650020, '235'));
        await settle();

        expect(findCategoryLine()?.textContent).toContain('Action [FR]');
        expect(findCategoryLine()?.textContent).not.toContain('Kids');
    });

    it('follows the title when another sheet opens in its place', async () => {
        await setup();
        stubs.selectedItem.set(film(650020, '235'));
        await settle();
        expect(findCategoryLine()?.textContent).toContain('Action [FR]');

        stubs.routeParams.next({ vodId: '650021', categoryId: '235' });
        stubs.selectedItem.set(film(650021, '7'));
        await settle();

        expect(findCategoryLine()?.textContent).toContain('Kids');
        expect(findCategoryLine()?.textContent).not.toContain('Action [FR]');
    });

    it("reads the provider's id, never the base's own id", async () => {
        // Base row 235 is another category: only `xtream_id` is the
        // provider's id the film carries.
        stubs.vodCategories.set([
            storedCategory(
                235,
                999,
                'Mauvaise'
            ) as unknown as Partial<XtreamCategory>,
            storedCategory(
                3,
                235,
                'Action [FR]'
            ) as unknown as Partial<XtreamCategory>,
        ]);
        await setup();
        stubs.selectedItem.set(film(650020, '235'));
        await settle();

        expect(findCategoryLine()?.textContent).toContain('Action [FR]');
        expect(findCategoryLine()?.textContent).not.toContain('Mauvaise');
    });

    describe('under Electron', () => {
        it('names a hidden category from the base, read once', async () => {
            getAllCategories.mockResolvedValue([
                storedCategory(12, 444, 'Catch [EN]', true),
            ]);
            await setup(true);
            stubs.selectedItem.set(film(650020, '444'));
            await settle();

            expect(findCategoryLine()?.textContent).toContain('Catch [EN]');
            expect(getAllCategories).toHaveBeenCalledTimes(1);
            expect(getAllCategories).toHaveBeenCalledWith(
                'playlist-1',
                'movies'
            );

            // Another hidden film of the account: the same read serves.
            openedWithoutCategory('650021');
            stubs.selectedItem.set(film(650021, '444'));
            await settle();
            expect(findCategoryLine()?.textContent).toContain('Catch [EN]');
            expect(getAllCategories).toHaveBeenCalledTimes(1);
        });

        it('reads nothing when the loaded list knows the category', async () => {
            await setup(true);
            stubs.selectedItem.set(film(650020, '235'));
            await settle();

            expect(findCategoryLine()?.textContent).toContain('Action [FR]');
            expect(getAllCategories).not.toHaveBeenCalled();
        });

        it('shows nothing, and throws nothing, when the read fails', async () => {
            getAllCategories.mockRejectedValue(new Error('base fermée'));
            await setup(true);
            stubs.selectedItem.set(film(650020, '444'));
            await settle();

            const categoryLine = findCategoryLine();
            expect(categoryLine).toBeNull();
            expect(fixture.nativeElement.textContent).not.toContain(
                'undefined'
            );
        });
    });

    it('reads no base on the web (no slow request)', async () => {
        await setup(false);
        stubs.selectedItem.set(film(650020, '444'));
        await settle();

        expect(findCategoryLine()).toBeNull();
        expect(getAllCategories).not.toHaveBeenCalled();
    });

    /**
     * 3R-FICHE-PUCE-LANGUE-CATEGORIE (Hugo, 7 Dec 2026, 03:14: « 7. Oui »):
     * a film without a tag wears the language of ITS category — the one the
     * line names; a name without a language gives no chip, never the
     * address's —, the address's category only while its own name is not
     * found.
     */
    describe('the language chip', () => {
        it('follows its own category with no category chosen (as from « Nouveautés »)', async () => {
            await setup();
            stubs.selectedItem.set(film(650020, '40'));
            await settle();

            expect(findLanguageChip()?.textContent?.trim()).toBe('Québec');
        });

        it('follows its own category, not another one the address keeps', async () => {
            stubs.routeParams.next({ vodId: '650020', categoryId: '41' });
            await setup();
            stubs.selectedItem.set(film(650020, '40'));
            await settle();

            expect(findLanguageChip()?.textContent?.trim()).toBe('Québec');
        });

        it('shows none when its own category names no language, whatever the address names', async () => {
            stubs.routeParams.next({ vodId: '650020', categoryId: '40' });
            await setup();
            stubs.selectedItem.set(film(650020, '41'));
            await settle();

            expect(findCategoryLine()?.textContent).toContain('VOD | Action');
            expect(findLanguageChip()).toBeNull();
        });

        it("falls back on the address's category for a film without one", async () => {
            stubs.routeParams.next({ vodId: '650020', categoryId: '40' });
            await setup();
            stubs.selectedItem.set(film(650020));
            await settle();

            expect(findLanguageChip()?.textContent?.trim()).toBe('Québec');
        });

        it("falls back on the address's category when no list knows its own", async () => {
            stubs.routeParams.next({ vodId: '650020', categoryId: '40' });
            await setup();
            stubs.selectedItem.set(film(650020, '999'));
            await settle();

            expect(findCategoryLine()).toBeNull();
            expect(findLanguageChip()?.textContent?.trim()).toBe('Québec');
        });

        it("falls back on the address's category when the base cannot be read under Electron", async () => {
            getAllCategories.mockRejectedValue(new Error('base fermée'));
            stubs.routeParams.next({ vodId: '650020', categoryId: '40' });
            await setup(true);
            stubs.selectedItem.set(film(650020, '444'));
            await settle();

            expect(findCategoryLine()).toBeNull();
            expect(findLanguageChip()?.textContent?.trim()).toBe('Québec');
            expect(getAllCategories).toHaveBeenCalledTimes(1);
            expect(getAllCategories).toHaveBeenCalledWith(
                'playlist-1',
                'movies'
            );
        });

        it('follows the next film when a similar one opens in its place', async () => {
            stubs.routeParams.next({ vodId: '650020', categoryId: '40' });
            await setup();
            stubs.selectedItem.set(film(650020, '40'));
            await settle();
            expect(findLanguageChip()?.textContent?.trim()).toBe('Québec');

            // The component is reused (the Similar rail). The address stays on
            // 40 on purpose: only the next film's own category (41) can take
            // the chip away — the old address-based chip would stay « Québec ».
            stubs.routeParams.next({ vodId: '650021', categoryId: '40' });
            stubs.selectedItem.set(film(650021, '41'));
            await settle();

            expect(findCategoryLine()?.textContent).toContain('VOD | Action');
            expect(findLanguageChip()).toBeNull();
        });

        it('takes the language of the next film when a similar one opens in its place', async () => {
            stubs.routeParams.next({ vodId: '650020', categoryId: '41' });
            await setup();
            stubs.selectedItem.set(film(650020, '41'));
            await settle();
            expect(findLanguageChip()).toBeNull();

            // The address stays on 41 on purpose (the rail itself goes to the
            // next film's own category): only the film's own category (40) can
            // bring the chip — the old address-based chip would show none.
            stubs.routeParams.next({ vodId: '650021', categoryId: '41' });
            stubs.selectedItem.set(film(650021, '40'));
            await settle();

            expect(findCategoryLine()?.textContent).toContain(
                'VOD | QC | Films'
            );
            expect(findLanguageChip()?.textContent?.trim()).toBe('Québec');
        });

        it('names a hidden category under Electron, for the chip and the line, with one read', async () => {
            getAllCategories.mockResolvedValue([
                storedCategory(12, 444, 'VOD | QC | Films', true),
            ]);
            await setup(true);
            stubs.selectedItem.set(film(650020, '444'));
            await settle();

            expect(findLanguageChip()?.textContent?.trim()).toBe('Québec');
            expect(findCategoryLine()?.textContent).toContain(
                'VOD | QC | Films'
            );
            expect(getAllCategories).toHaveBeenCalledTimes(1);
        });

        it('lets the sheet close while the base is read, and names it on the next sheet without a 2nd read', async () => {
            let answer: (rows: XtreamCategoryFromDb[]) => void = () =>
                undefined;
            getAllCategories.mockReturnValueOnce(
                new Promise<XtreamCategoryFromDb[]>((done) => {
                    answer = done;
                })
            );
            await setup(true);
            stubs.selectedItem.set(film(650020, '444'));
            fixture.detectChanges();
            await new Promise((done) => setTimeout(done, 0));
            expect(getAllCategories).toHaveBeenCalledTimes(1);
            fixture.destroy();

            answer([storedCategory(12, 444, 'VOD | QC | Films', true)]);
            await new Promise((done) => setTimeout(done, 0));

            fixture = TestBed.createComponent(VodDetailsRouteComponent);
            await settle();

            expect(findLanguageChip()?.textContent?.trim()).toBe('Québec');
            expect(findCategoryLine()?.textContent).toContain(
                'VOD | QC | Films'
            );
            expect(getAllCategories).toHaveBeenCalledTimes(1);
        });

        it('takes its own category once the base answers, the address meanwhile', async () => {
            let answer: (rows: XtreamCategoryFromDb[]) => void = () =>
                undefined;
            getAllCategories.mockReturnValueOnce(
                new Promise<XtreamCategoryFromDb[]>((done) => {
                    answer = done;
                })
            );
            stubs.routeParams.next({ vodId: '650020', categoryId: '40' });
            await setup(true);
            stubs.selectedItem.set(film(650020, '444'));
            await settle();

            expect(findCategoryLine()).toBeNull();
            expect(findLanguageChip()?.textContent?.trim()).toBe('Québec');

            answer([storedCategory(12, 444, 'VOD | Action', true)]);
            await settle();

            expect(findCategoryLine()?.textContent).toContain('VOD | Action');
            expect(findLanguageChip()).toBeNull();
            expect(getAllCategories).toHaveBeenCalledTimes(1);
            expect(getAllCategories).toHaveBeenCalledWith(
                'playlist-1',
                'movies'
            );
        });
    });
});
