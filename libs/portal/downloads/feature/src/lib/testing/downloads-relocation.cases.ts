import type { WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { convertToParamMap } from '@angular/router';
import { DownloadsComponent } from '../downloads.component';
import { DownloadDiskTabComponent } from '../library/download-disk-tab.component';
import { deferred, download } from './download-item.fixture';
import type { DownloadsOpeningState } from './downloads-opening.cases';

interface FolderState extends DownloadsOpeningState {
    readonly downloadsService: DownloadsOpeningState['downloadsService'] & {
        readonly downloadFolder: WritableSignal<string>;
    };
}

/**
 * Moving a download's file to another folder, and looking for a lost one; the
 * phone, which has no folder. On the manager suite's fixture: kept apart, as
 * the opening cases, so the suite stays under the file-length budget (eslint
 * max-lines, 1200 for tests).
 */
export function registerRelocationCases(state: () => FolderState) {
    it('says on the phone what is free there, with no folder nor speed test (6.3)', async () => {
        const { downloadsService, fixture } = state();
        const speedTest = ({ nativeElement }: typeof fixture) =>
            nativeElement.querySelector('app-download-speed-test');
        expect(speedTest(fixture)).not.toBeNull();
        const bridge = window as unknown as { electron?: unknown };
        const before = bridge.electron;
        bridge.electron = undefined;
        const app = globalThis as { AuroraPhone?: unknown };
        app.AuroraPhone = {
            tell: jest.fn(),
            downloads: {
                downloadsDiskSpace: async () => ({
                    freeBytes: 20.5 * 1024 ** 3,
                }),
            },
        };
        try {
            fixture.destroy();
            downloadsService.downloadFolder.set('phone');
            const page = TestBed.createComponent(DownloadsComponent);
            page.detectChanges();
            await new Promise((resolve) => setTimeout(resolve));
            page.detectChanges();
            const byTestId = (id: string) =>
                page.nativeElement.querySelector(`[data-test-id="${id}"]`);
            expect(byTestId('downloads-folder')?.textContent?.trim()).toMatch(
                /^20\.5\s\S+ free$/
            );
            expect(byTestId('downloads-change-folder')).toBeNull();
            expect(speedTest(page)).toBeNull();
            page.destroy();
        } finally {
            bridge.electron = before;
            delete app.AuroraPhone;
        }
    });

    it('moves files from « Sur le disque », the copy shown in both tabs, and looks for a lost one (idea 145)', async () => {
        const { downloads, fixture, queryParams, snackBar } = state();
        const bridge = window as unknown as { electron?: unknown };
        const before = bridge.electron;
        const answer = deferred<{ outcome: 'canceled' }>();
        const relocate = jest.fn(() => answer.promise);
        const stop = jest.fn(async () => undefined);
        const find = jest.fn(async () => ({ outcome: 'canceled' }));
        let tell: (progress: unknown) => void = () => undefined;
        bridge.electron = {
            downloadsRelocateFiles: relocate,
            downloadsStopRelocation: stop,
            downloadsFindFile: find,
            onDownloadsRelocateProgress: (callback: typeof tell) => {
                tell = callback;
                return () => undefined;
            },
        };
        try {
            fixture.destroy();
            const film = download(1);
            downloads.set([film, download(2, { fileAvailability: 'missing' })]);
            const page = TestBed.createComponent(DownloadsComponent);
            const root = page.nativeElement as HTMLElement;
            const byTestId = (id: string) =>
                root.querySelector<HTMLElement>(`[data-test-id="${id}"]`);
            const show = async (view: 'active' | 'disk') => {
                queryParams.next(convertToParamMap({ view }));
                await page.whenStable();
                page.detectChanges();
            };
            await show('disk');

            const disk: DownloadDiskTabComponent = page.debugElement.query(
                By.directive(DownloadDiskTabComponent)
            ).componentInstance;
            expect(disk.canRelocate()).toBe(true);
            disk.relocateMany.emit([film]);
            expect(relocate).toHaveBeenCalledWith([1]);
            // On one disk the move is instant: nothing to show.
            page.detectChanges();
            expect(byTestId('downloads-relocation')).toBeNull();

            tell({ downloadId: 1, movedBytes: 1, totalBytes: 4 });
            page.detectChanges();
            const gauge = () =>
                byTestId('downloads-relocation')
                    ?.querySelector('[role="progressbar"]')
                    ?.getAttribute('aria-valuenow');
            expect(gauge()).toBe('25');
            await show('active');
            expect(gauge()).toBe('25');
            byTestId('downloads-relocation-stop')?.click();
            expect(stop).toHaveBeenCalledTimes(1);

            root.querySelector<HTMLElement>(
                '[data-test-action="find-file"]'
            )?.click();
            expect(find).toHaveBeenCalledWith(2);

            answer.resolve({ outcome: 'canceled' });
            await new Promise((resolve) => setTimeout(resolve));
            page.detectChanges();
            expect(byTestId('downloads-relocation')).toBeNull();
            expect(snackBar.open).not.toHaveBeenCalled();
        } finally {
            bridge.electron = before;
        }
    });
}
