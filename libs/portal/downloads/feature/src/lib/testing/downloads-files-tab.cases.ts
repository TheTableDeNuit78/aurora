import type { WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { convertToParamMap } from '@angular/router';
import { PcLibraryService } from '@iptvnator/services/pc-library';
import type { PcLibraryContents } from '@iptvnator/shared/interfaces';
import { DownloadsComponent } from '../downloads.component';
import type { DownloadsOpeningState } from './downloads-opening.cases';

interface FilesTabState extends DownloadsOpeningState {
    readonly downloadsService: DownloadsOpeningState['downloadsService'] & {
        readonly isAvailable: WritableSignal<boolean>;
    };
}

const FILM = {
    id: 'a',
    kind: 'film',
    modifiedAt: 1,
    playsHere: true,
    sizeBytes: 1,
    title: 'Dune',
} as const;
const EMPTY: PcLibraryContents = { files: [], folders: [], reading: false };

/**
 * « Mes fichiers » (Hugo, 25 Dec 2026 at 16:08): the films that were on his
 * disks before Aurora, a third tab of the page. On the manager suite's
 * fixture, kept apart as the relocation cases, so the suite stays under the
 * file-length budget (eslint max-lines, 1200 for tests).
 */
export function registerFilesTabCases(state: () => FilesTabState) {
    describe('the tab « Mes fichiers »', () => {
        const bridge = window as unknown as { electron?: unknown };
        const before = bridge.electron;
        let page: DownloadsOpeningState['fixture'];
        const root = () => page.nativeElement as HTMLElement;
        const byTestId = (id: string) =>
            root().querySelector<HTMLElement>(`[data-test-id="${id}"]`);
        const tabs = () => [
            ...root().querySelectorAll<HTMLElement>('[role="tab"]'),
        ];
        const show = async (view?: string) => {
            state().queryParams.next(convertToParamMap(view ? { view } : {}));
            await page.whenStable();
            page.detectChanges();
        };
        /** The page opened again, on a PC that knows these files. */
        const withFiles = (contents = EMPTY) => {
            const pcLibraryGet = jest.fn(async () => contents);
            bridge.electron = {
                onPcLibraryChanged: () => () => undefined,
                pcLibraryGet,
            };
            page.destroy();
            page = TestBed.createComponent(DownloadsComponent);
            return pcLibraryGet;
        };

        beforeEach(() => {
            page = state().fixture;
        });
        afterEach(() => {
            page.destroy();
            bridge.electron = before;
        });

        it('comes third, counts its titles once they are read, and wakes no disk before', async () => {
            await show('active');
            expect(tabs()).toHaveLength(2);

            const read = withFiles({
                ...EMPTY,
                files: [
                    FILM,
                    ...[1, 2].map((episode) => ({
                        ...FILM,
                        episode,
                        id: `e${episode}`,
                        kind: 'episode' as const,
                        season: 1,
                        seriesTitle: 'Le Bureau',
                    })),
                ],
            });
            await show('active');
            expect(tabs().map(({ id }) => id)).toEqual([
                'downloads-tab-active',
                'downloads-tab-disk',
                'downloads-tab-files',
            ]);
            const count = () =>
                tabs()[2].querySelector('.downloads__tab-count')?.textContent;
            expect(count()).toBeUndefined();
            expect(read).not.toHaveBeenCalled();

            await TestBed.inject(PcLibraryService).load();
            await show('active');
            // A film and a series, whatever the episodes.
            expect(count()).toBe('2');
        });

        it('opens by its address, without the folder of the downloads', async () => {
            // A page that has no such files: its first tab.
            await show('files');
            expect(page.componentInstance.tab()).toBe('active');
            expect(byTestId('downloads-files')).toBeNull();
            const folder = () =>
                root().querySelector('.downloads__header-actions');
            expect(folder()).not.toBeNull();

            withFiles();
            await show('files');
            expect(page.componentInstance.tab()).toBe('files');
            expect(byTestId('downloads-files')).not.toBeNull();
            expect(byTestId('downloads-panel-active')).toBeNull();
            expect(byTestId('downloads-disk')).toBeNull();
            expect(folder()).toBeNull();
            expect(tabs()[2].getAttribute('aria-selected')).toBe('true');
        });

        it('goes from a tab to the one beside it with ← and →, round again at the end', async () => {
            const { router } = state();
            withFiles();
            document.body.append(root());
            const press = async (from: string, key: string) => {
                await show(from);
                router.navigate.mockClear();
                byTestId(`downloads-tab-${from}`)?.dispatchEvent(
                    new KeyboardEvent('keydown', { key })
                );
                const [[, { queryParams: to }]] = router.navigate.mock.calls;
                expect(document.activeElement?.id).toBe(
                    `downloads-tab-${to.view}`
                );
                return to.view;
            };
            expect(await press('active', 'ArrowRight')).toBe('disk');
            expect(await press('disk', 'ArrowRight')).toBe('files');
            expect(await press('files', 'ArrowRight')).toBe('active');
            expect(await press('active', 'ArrowLeft')).toBe('files');
        });

        it('is the whole page of a phone, which downloads nothing by itself', async () => {
            state().downloadsService.isAvailable.set(false);
            withFiles();
            await show();
            expect(page.componentInstance.tab()).toBe('files');
            expect(byTestId('downloads-tabs')).toBeNull();
            expect(byTestId('downloads-files')).not.toBeNull();
            expect(root().querySelector('h1')?.textContent?.trim()).toBe(
                'DOWNLOADS.TABS.FILES'
            );
            expect(root().textContent).not.toContain('NOT_AVAILABLE');
        });
    });
}
