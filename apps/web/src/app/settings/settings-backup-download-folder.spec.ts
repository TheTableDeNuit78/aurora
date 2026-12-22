import {
    Component,
    createEnvironmentInjector,
    EnvironmentInjector,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { DownloadsService, SettingsStore } from '@iptvnator/services';
import { Language } from '@iptvnator/shared/interfaces';
import {
    selectAllPlaylistsMeta,
    selectIsEpgAvailable,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    PlaylistBackupImportSummary,
    PlaylistBackupService,
} from '@iptvnator/services/playlist-backup';
import { provideMockStore } from '@ngrx/store/testing';
import { TranslateModule } from '@ngx-translate/core';
import { MockProvider } from 'ng-mocks';
import { AppDateLocaleService } from '../app-date-locales';
import { SettingsBackupFacade } from './settings-backup.facade';
import { SettingsSnackbarService } from './settings-snackbar.service';
import {
    createElectronStub,
    MatSnackBarStub,
} from './test-stubs/settings-test-harness.stub';
import { settingsHolding } from './test-stubs/settings-store-holding.stub';
import { backupFileWithDownloadFolder } from './test-stubs/backup-file.stub';

/**
 * 3R-SAUVEGARDE-DOSSIER-CHOISIR (Hugo, 7 Dec 2026 at 03:14, « 6. Oui »): after
 * a file restore, Settings offers the backup's download folder; « Choose this
 * folder » opens the native dialog on it. Same setup as
 * settings-backup.facade.spec.ts.
 */

const SUMMARY: PlaylistBackupImportSummary = {
    imported: 0,
    merged: 1,
    skipped: 0,
    failed: 0,
    errors: [],
};

/** One macrotask turn: every promise chain that can already run ends (the folder check included); a check still unanswered stays pending. */
const settled = () => new Promise<void>((resolve) => setTimeout(resolve));

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => (resolve = done));
    return { promise, resolve };
}

/** Provides the facade like the Settings screen does (a node injector). */
@Component({ template: '', providers: [SettingsBackupFacade] })
class SettingsScreenStub {}

describe('SettingsBackupFacade: the backup download folder', () => {
    const originalElectron = window.electron;
    let facade: SettingsBackupFacade;
    let importBackup: jest.Mock<
        Promise<PlaylistBackupImportSummary>,
        Parameters<PlaylistBackupService['importBackup']>
    >;
    let downloadsFolderExists: jest.Mock<Promise<boolean>, [folder: string]>;
    let selectFolder: jest.Mock<Promise<string | null>, [defaultPath?: string]>;

    beforeEach(() => {
        importBackup = jest.fn<
            Promise<PlaylistBackupImportSummary>,
            Parameters<PlaylistBackupService['importBackup']>
        >();
        downloadsFolderExists = jest.fn<Promise<boolean>, [folder: string]>(
            async () => true
        );
        window.electron = {
            ...createElectronStub(),
            downloadsFolderExists,
            downloadsGetDefaultFolder: jest.fn<Promise<string>, []>(
                async () => 'C:\\Users\\hugo\\Downloads'
            ),
        };
        selectFolder = jest.fn<Promise<string | null>, [defaultPath?: string]>(
            async () => null
        );
        const downloads: Pick<DownloadsService, 'selectFolder'> = {
            selectFolder,
        };
        TestBed.configureTestingModule({
            providers: [
                SettingsBackupFacade,
                SettingsSnackbarService,
                { provide: MatSnackBar, useClass: MatSnackBarStub },
                MockProvider(PlaylistBackupService, { importBackup }),
                MockProvider(XtreamStore, {
                    reconcilePendingRestoreBlock: jest.fn<boolean, []>(),
                }),
                {
                    provide: SettingsStore,
                    useValue: settingsHolding(() => Language.FRENCH),
                },
                MockProvider(AppDateLocaleService, {
                    use: jest.fn<Promise<void>, [string]>(() =>
                        Promise.resolve()
                    ),
                }),
                { provide: DownloadsService, useValue: downloads },
                provideMockStore({
                    selectors: [
                        { selector: selectAllPlaylistsMeta, value: [] },
                        { selector: selectIsEpgAvailable, value: false },
                        { selector: selectPlaylistsLoadingFlag, value: true },
                    ],
                }),
            ],
            imports: [TranslateModule.forRoot()],
        });
        facade = TestBed.inject(SettingsBackupFacade);
        importBackup.mockResolvedValue(SUMMARY);
    });

    afterEach(() => {
        window.electron = originalElectron;
    });

    /** « Import », then a file chosen: resolves once the restore ends. */
    function startRestore(text: () => Promise<string>): Promise<void> {
        const input = document.createElement('input');
        const file = { text } as unknown as File;
        Object.defineProperty(input, 'files', { value: [file] });
        const addEventListener = jest.spyOn(input, 'addEventListener');
        jest.spyOn(input, 'click').mockImplementation();
        const createElement = jest
            .spyOn(document, 'createElement')
            .mockReturnValue(input);
        try {
            facade.importData(() => undefined);
        } finally {
            createElement.mockRestore();
        }
        const changeListener = addEventListener.mock.calls.find(
            ([type]) => type === 'change'
        )?.[1];
        if (typeof changeListener !== 'function') {
            throw new Error(
                'importData added no change listener (still busy?)'
            );
        }
        return (changeListener as (event: Event) => Promise<void>)({
            target: input,
        } as unknown as Event);
    }

    const restore = (json: string) => startRestore(async () => json);

    async function offered(): Promise<void> {
        await restore(backupFileWithDownloadFolder('C:\\Films'));
        await settled();
        expect(facade.downloadFolderOffer()).toBe('C:\\Films');
    }

    it('shows the summary without waiting for the folder check', async () => {
        downloadsFolderExists.mockReturnValue(
            new Promise<boolean>(() => undefined)
        );

        void restore(backupFileWithDownloadFolder('C:\\Films'));
        await settled();

        expect(downloadsFolderExists).toHaveBeenCalledWith('C:\\Films');
        expect(facade.isImportingData()).toBe(false);
        expect(facade.importSummary()).toEqual(SUMMARY);
        expect(facade.downloadFolderOffer()).toBeNull();
    });

    it('offers the backup folder once it is found on this PC', async () => {
        await offered();
        expect(downloadsFolderExists).toHaveBeenCalledWith('C:\\Films');
    });

    it('drops a late answer of an earlier restore', async () => {
        const firstCheck = deferred<boolean>();
        downloadsFolderExists.mockReturnValueOnce(firstCheck.promise);
        await restore(backupFileWithDownloadFolder('C:\\Films'));
        expect(downloadsFolderExists).toHaveBeenCalledWith('C:\\Films');

        await restore('{}');
        await settled();
        firstCheck.resolve(true);
        await settled();

        expect(facade.downloadFolderOffer()).toBeNull();
    });

    it('keeps the later restore offer when an earlier one answers late', async () => {
        const firstCheck = deferred<boolean>();
        downloadsFolderExists.mockReturnValueOnce(firstCheck.promise);
        await restore(backupFileWithDownloadFolder('C:\\Films'));

        await restore(backupFileWithDownloadFolder('D:\\Series'));
        await settled();
        expect(facade.downloadFolderOffer()).toBe('D:\\Series');

        firstCheck.resolve(true);
        await settled();

        expect(facade.downloadFolderOffer()).toBe('D:\\Series');
        expect(downloadsFolderExists).toHaveBeenNthCalledWith(1, 'C:\\Films');
    });

    it('drops a late answer of an earlier restore when the next one fails', async () => {
        const firstCheck = deferred<boolean>();
        downloadsFolderExists.mockReturnValueOnce(firstCheck.promise);
        await restore(backupFileWithDownloadFolder('C:\\Films'));
        expect(downloadsFolderExists).toHaveBeenCalledWith('C:\\Films');

        importBackup.mockRejectedValueOnce(new Error('broken backup'));
        await restore(backupFileWithDownloadFolder('D:\\Series'));
        firstCheck.resolve(true);
        await settled();

        expect(facade.importFailed()).toBe(true);
        expect(facade.downloadFolderOffer()).toBeNull();
        expect(downloadsFolderExists).toHaveBeenCalledTimes(1);
    });

    it('drops a late answer that comes while the next file is still being read', async () => {
        const firstCheck = deferred<boolean>();
        downloadsFolderExists.mockReturnValueOnce(firstCheck.promise);
        await restore(backupFileWithDownloadFolder('C:\\Films'));
        expect(downloadsFolderExists).toHaveBeenCalledWith('C:\\Films');

        // The second file is still being read: the restore has not ended.
        void startRestore(() => new Promise<string>(() => undefined));
        firstCheck.resolve(true);
        await settled();

        expect(facade.isImportingData()).toBe(true);
        expect(facade.downloadFolderOffer()).toBeNull();
    });

    it('clears the offer as soon as another restore starts', async () => {
        await offered();

        // The second file is still being read: the restore has not ended.
        void startRestore(() => new Promise<string>(() => undefined));

        expect(facade.downloadFolderOffer()).toBeNull();
    });

    it('clears the chosen folder as soon as another restore starts', async () => {
        await offered();
        selectFolder.mockResolvedValue('C:\\Films');
        await facade.chooseOfferedDownloadFolder();
        expect(facade.downloadFolderChosen()).toBe('C:\\Films');

        // The second file is still being read: the restore has not ended.
        void startRestore(() => new Promise<string>(() => undefined));

        expect(facade.downloadFolderChosen()).toBeNull();
    });

    it('offers the folder again when the same backup is restored twice', async () => {
        await offered();
        await offered();
        expect(downloadsFolderExists).toHaveBeenCalledTimes(2);
        expect(downloadsFolderExists).toHaveBeenNthCalledWith(2, 'C:\\Films');
    });

    it('passes the offered folder to the native dialog and says the choice', async () => {
        await offered();
        selectFolder.mockResolvedValue('C:\\Films');

        await facade.chooseOfferedDownloadFolder();

        expect(selectFolder).toHaveBeenCalledWith('C:\\Films');
        expect(facade.downloadFolderOffer()).toBeNull();
        expect(facade.downloadFolderChosen()).toBe('C:\\Films');
        expect(facade.isChoosingDownloadFolder()).toBe(false);
    });

    it('says the folder the dialog returns, not the offered one', async () => {
        await offered();
        selectFolder.mockResolvedValue('D:\\Videos');

        await facade.chooseOfferedDownloadFolder();

        expect(selectFolder).toHaveBeenCalledWith('C:\\Films');
        expect(facade.downloadFolderOffer()).toBeNull();
        expect(facade.downloadFolderChosen()).toBe('D:\\Videos');
    });

    it('keeps the offer when the dialog is cancelled', async () => {
        await offered();
        selectFolder.mockResolvedValue(null);

        await facade.chooseOfferedDownloadFolder();

        expect(facade.downloadFolderOffer()).toBe('C:\\Films');
        expect(facade.downloadFolderChosen()).toBeNull();
        expect(selectFolder).toHaveBeenCalledWith('C:\\Films');
        expect(facade.isChoosingDownloadFolder()).toBe(false);

        selectFolder.mockResolvedValue('C:\\Films');
        await facade.chooseOfferedDownloadFolder();

        expect(selectFolder).toHaveBeenCalledTimes(2);
        expect(selectFolder).toHaveBeenLastCalledWith('C:\\Films');
        expect(facade.downloadFolderChosen()).toBe('C:\\Films');
    });

    it('chooses another folder after a cancelled dialog', async () => {
        await offered();
        selectFolder.mockResolvedValueOnce(null);
        await facade.chooseOfferedDownloadFolder();
        expect(facade.downloadFolderOffer()).toBe('C:\\Films');

        selectFolder.mockResolvedValueOnce('D:\\Videos');
        await facade.chooseOfferedDownloadFolder();

        expect(selectFolder).toHaveBeenCalledTimes(2);
        expect(selectFolder).toHaveBeenLastCalledWith('C:\\Films');
        expect(facade.downloadFolderChosen()).toBe('D:\\Videos');
        expect(facade.downloadFolderOffer()).toBeNull();
    });

    it('opens one dialog for two clicks', async () => {
        await offered();
        const dialog = deferred<string | null>();
        selectFolder.mockReturnValue(dialog.promise);

        const first = facade.chooseOfferedDownloadFolder();
        const second = facade.chooseOfferedDownloadFolder();

        expect(selectFolder).toHaveBeenCalledTimes(1);
        expect(facade.isChoosingDownloadFolder()).toBe(true);
        dialog.resolve(null);
        await Promise.all([first, second]);
        await settled();
        expect(selectFolder).toHaveBeenCalledTimes(1);
        expect(facade.isChoosingDownloadFolder()).toBe(false);
    });

    it('opens no dialog while another backup task runs', async () => {
        await offered();
        facade.isExportingData.set(true);

        await facade.chooseOfferedDownloadFolder();

        expect(selectFolder).not.toHaveBeenCalled();
        expect(facade.downloadFolderOffer()).toBe('C:\\Films');
        expect(facade.isChoosingDownloadFolder()).toBe(false);
    });

    it('opens no dialog while the backup file chooser is open', async () => {
        await offered();
        const input = document.createElement('input');
        jest.spyOn(input, 'click').mockImplementation();
        const createElement = jest
            .spyOn(document, 'createElement')
            .mockReturnValue(input);
        try {
            facade.importData(() => undefined);
        } finally {
            createElement.mockRestore();
        }
        expect(facade.isBusy()).toBe(true);

        await facade.chooseOfferedDownloadFolder();

        expect(selectFolder).not.toHaveBeenCalled();
        expect(facade.downloadFolderOffer()).toBe('C:\\Films');
        expect(facade.isChoosingDownloadFolder()).toBe(false);
    });

    it('offers nothing when the restore fails', async () => {
        importBackup.mockRejectedValue(new Error('broken backup'));

        await restore(backupFileWithDownloadFolder('C:\\Films'));
        await settled();

        expect(facade.importFailed()).toBe(true);
        expect(facade.downloadFolderOffer()).toBeNull();
        expect(downloadsFolderExists).not.toHaveBeenCalled();
    });

    it('refuses another backup task while the dialog is open', async () => {
        await offered();
        const dialog = deferred<string | null>();
        selectFolder.mockReturnValue(dialog.promise);
        const choosing = facade.chooseOfferedDownloadFolder();
        expect(facade.isBusy()).toBe(true);
        const create = jest.spyOn(document, 'createElement');
        try {
            facade.importData(() => undefined);
            expect(create).not.toHaveBeenCalledWith('input');
        } finally {
            create.mockRestore();
        }
        dialog.resolve('C:\\Films');
        await choosing;
        expect(facade.isBusy()).toBe(false);
    });

    it('frees the backup tasks in the same turn as it says the chosen folder', async () => {
        await offered();
        selectFolder.mockResolvedValue('D:\\Videos');
        const busyOnceSaid: boolean[] = [];
        const say = facade.downloadFolderChosen.set.bind(
            facade.downloadFolderChosen
        );
        jest.spyOn(facade.downloadFolderChosen, 'set').mockImplementation(
            (folder) => {
                say(folder);
                void Promise.resolve().then(() =>
                    busyOnceSaid.push(facade.isBusy())
                );
            }
        );

        await facade.chooseOfferedDownloadFolder();
        await settled();

        expect(facade.downloadFolderChosen()).toBe('D:\\Videos');
        expect(busyOnceSaid).toEqual([false]);
    });

    it.each([false, true])(
        'gives the focus back after a dialog closed without a choice, never if it moved elsewhere (focus moved: %s)',
        async (moved) => {
            await offered();
            const trigger = document.createElement('button');
            const other = document.createElement('button');
            document.body.append(trigger, other);
            try {
                trigger.focus();
                const dialog = deferred<string | null>();
                selectFolder.mockReturnValue(dialog.promise);
                const choosing = facade.chooseOfferedDownloadFolder();
                trigger.blur();
                expect(document.activeElement).toBe(document.body);
                if (moved) other.focus();
                dialog.resolve(null);
                await choosing;
                TestBed.tick();
                expect(document.activeElement).toBe(moved ? other : trigger);
            } finally {
                trigger.remove();
                other.remove();
            }
        }
    );

    it('gives the focus back when the dialog fails', async () => {
        await offered();
        const trigger = document.createElement('button');
        document.body.append(trigger);
        try {
            trigger.focus();
            selectFolder.mockRejectedValue(new Error('dialog failed'));
            const choosing = facade.chooseOfferedDownloadFolder();
            trigger.blur();
            expect(document.activeElement).toBe(document.body);
            await choosing;
            TestBed.tick();
            expect(document.activeElement).toBe(trigger);
        } finally {
            trigger.remove();
        }
    });

    it('keeps the offer when the dialog fails', async () => {
        await offered();
        selectFolder.mockRejectedValue(new Error('dialog failed'));

        await facade.chooseOfferedDownloadFolder();

        expect(facade.downloadFolderOffer()).toBe('C:\\Films');
        expect(facade.downloadFolderChosen()).toBeNull();
        expect(facade.isChoosingDownloadFolder()).toBe(false);
    });

    it.each([
        { closes: 'without a choice', outcome: null },
        { closes: 'on a folder', outcome: 'D:\\Videos' },
        { closes: 'on a failure', outcome: new Error('dialog failed') },
    ])(
        'ends quietly when Settings closes while the dialog is open (it closes $closes)',
        async ({ outcome }) => {
            const settings = createEnvironmentInjector(
                [SettingsBackupFacade],
                TestBed.inject(EnvironmentInjector)
            );
            facade = settings.get(SettingsBackupFacade);
            await offered();
            const dialog = deferred<string | null>();
            selectFolder.mockReturnValue(
                dialog.promise.then((folder) => {
                    if (outcome instanceof Error) throw outcome;
                    return folder;
                })
            );
            const choosing = facade.chooseOfferedDownloadFolder();

            settings.destroy();
            dialog.resolve(outcome instanceof Error ? null : outcome);

            await expect(choosing).resolves.toBeUndefined();
            expect(facade.isChoosingDownloadFolder()).toBe(false);
        }
    );

    it('ends quietly when the Settings screen is destroyed while the dialog is open', async () => {
        const screen = TestBed.createComponent(SettingsScreenStub);
        facade = screen.debugElement.injector.get(SettingsBackupFacade);
        await offered();
        const dialog = deferred<string | null>();
        selectFolder.mockReturnValue(dialog.promise);
        const choosing = facade.chooseOfferedDownloadFolder();

        screen.destroy();
        dialog.resolve(null);

        await expect(choosing).resolves.toBeUndefined();
        expect(facade.isChoosingDownloadFolder()).toBe(false);
    });
});
