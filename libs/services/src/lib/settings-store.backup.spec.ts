import { EpgPreferencesService } from './epg-preferences.service';
import { EpgSourceSettingsService } from './epg-source-settings.service';
import { type DestroyableInjector, Injector } from '@angular/core';
import { StorageMap } from '@ngx-pwa/local-storage';
import { of, Subject, throwError } from 'rxjs';
import { Language, Settings } from '@iptvnator/shared/interfaces';
import { SettingsStore } from './settings-store.service';

/**
 * 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:43: « en commençant par les
 * réglages »): each saved version of the settings handed to the backup, and
 * the settings read back applied only on a PC that has none of its own (T3).
 */
describe('SettingsStore and the Firebase backup', () => {
    let storedSettings: Partial<Settings> | null;
    let injector: DestroyableInjector;
    let storage: { get: jest.Mock; set: jest.Mock };
    let originalBridge: typeof window.electron;
    let mirror: jest.Mock;
    let updateMain: jest.Mock;
    let readKept: jest.Mock;
    let restoredListener: ((settings: Partial<Settings>) => void) | undefined;
    let stopListening: jest.Mock;
    let destroyed: boolean;

    const create = () => {
        injector = Injector.create({
            providers: [
                EpgPreferencesService,
                SettingsStore,
                EpgSourceSettingsService,
                { provide: StorageMap, useValue: storage },
            ],
        });
        jest.spyOn(
            injector.get(EpgSourceSettingsService),
            'synchronize'
        ).mockResolvedValue(undefined);
        return injector.get(SettingsStore);
    };

    beforeEach(() => {
        storedSettings = null;
        storage = {
            get: jest.fn(() => of(storedSettings)),
            set: jest.fn(() => of(undefined)),
        };
        originalBridge = window.electron;
        mirror = jest.fn(() => Promise.resolve());
        updateMain = jest.fn(() => Promise.resolve());
        readKept = jest.fn(() => Promise.resolve({}));
        stopListening = jest.fn();
        restoredListener = undefined;
        destroyed = false;
        window.electron = {
            ...originalBridge,
            setEpgEnabled: jest.fn(() => Promise.resolve()),
            updateSettings: updateMain,
            firebaseBackupMirrorSettings: mirror,
            firebaseBackupReadSettings: readKept,
            onFirebaseBackupSettingsRestored: jest.fn((callback) => {
                restoredListener = callback;
                return stopListening;
            }),
        } as typeof window.electron;
    });

    afterEach(() => {
        if (!destroyed) injector?.destroy();
        window.electron = originalBridge;
    });

    it('hands the loaded settings to the backup once, and each saved version', async () => {
        storedSettings = { showCaptions: true, epgEnabled: false };
        const store = create();
        await store.loadSettings();
        await store.loadSettings();
        expect(mirror).toHaveBeenCalledTimes(1);
        expect(mirror.mock.calls[0][0]).toMatchObject({
            showCaptions: true,
            epgEnabled: false,
        });

        await store.updateSettings({ showCaptions: false });
        expect(mirror).toHaveBeenCalledTimes(2);
        expect(mirror.mock.calls[1][0]).toMatchObject({ showCaptions: false });
    });

    // 3R-LECTEURS-P18F-2-3: the MPV/VLC settings left with those players. A
    // value saved before stays on the PC until the next save, read by
    // nothing: never handed to the backup, and that save writes it out.
    it('never hands the backup the MPV/VLC settings a PC saved before, and its next save drops them', async () => {
        const removed = [
            'mpvPlayerPath',
            'vlcPlayerPath',
            'mpvPlayerArguments',
            'vlcPlayerArguments',
            'mpvReuseInstance',
            'vlcReuseInstance',
        ];
        storedSettings = {
            showCaptions: true,
            mpvPlayerPath: 'C:/mpv/mpv.exe',
            vlcPlayerPath: 'C:/VLC/vlc.exe',
            mpvPlayerArguments: '--fs',
            vlcPlayerArguments: '--fullscreen',
            mpvReuseInstance: true,
            vlcReuseInstance: true,
        } as Partial<Settings>;
        const store = create();
        await store.loadSettings();
        await store.updateSettings({ showCaptions: false });

        const handed = [
            ...mirror.mock.calls.map(([settings]) => settings),
            store.getSettings(),
            storage.set.mock.calls.at(-1)?.[1],
        ];
        expect(handed).toHaveLength(4);
        for (const settings of handed) {
            for (const key of removed) expect(settings).not.toHaveProperty(key);
        }
        expect(storage.set.mock.calls.at(-1)?.[1]).toMatchObject({
            showCaptions: false,
        });
    });

    // 3R-CODE-MORT-MAJ-DEBRANCHEES-F1: IPTVnator's update channel left with
    // its updater (Hugo #434, 16 Nov 2026: « Et sup les maj auto aussi »). A
    // channel saved before stays on the PC until the next save, read by
    // nothing, as the MPV/VLC settings above.
    it('never hands the backup the update channel a PC saved before, and its next save drops it', async () => {
        storedSettings = {
            showCaptions: true,
            updateChannel: 'nightly',
        } as Partial<Settings>;
        const store = create();
        await store.loadSettings();
        await store.updateSettings({ showCaptions: false });

        const handed = [
            ...mirror.mock.calls.map(([settings]) => settings),
            store.getSettings(),
            storage.set.mock.calls.at(-1)?.[1],
        ];
        expect(handed).toHaveLength(4);
        for (const settings of handed)
            expect(settings).not.toHaveProperty('updateChannel');
    });

    it('hands nothing when nothing is saved, or when a save fails', async () => {
        const store = create();
        await store.loadSettings();
        expect(mirror).not.toHaveBeenCalled();

        storage.set.mockImplementation(() =>
            throwError(() => new Error('quota'))
        );
        await store
            .updateSettings({ showCaptions: true })
            .catch(() => undefined);
        expect(mirror).not.toHaveBeenCalled();
    });

    it('hands the backup the language a save wrote, not one another save still writes', async () => {
        storedSettings = { language: Language.ENGLISH };
        const store = create();
        await store.loadSettings();
        const writeA = new Subject<void>();
        const writeC = new Subject<void>();
        storage.set
            .mockReturnValueOnce(writeA.asObservable())
            .mockReturnValueOnce(writeC.asObservable());
        const savingA = store.updateSettings({ language: Language.FRENCH });
        const savingC = store.updateSettings({ language: Language.ENGLISH });

        writeA.next();
        writeA.complete();
        await expect(savingA).resolves.toBeUndefined();
        // C still runs: the store shows its language, the backup gets A's.
        expect(store.language()).toBe(Language.ENGLISH);
        expect(mirror).toHaveBeenCalledTimes(2);
        expect(mirror.mock.calls[1][0]).toMatchObject({
            language: Language.FRENCH,
        });

        writeC.error(new Error('write C failed'));
        await expect(savingC).rejects.toThrow('write C failed');
        expect(mirror).toHaveBeenCalledTimes(2);
        expect(store.language()).toBe(Language.FRENCH);
    });

    // A { language: FRENCH } then C (the change given), both still writing.
    const startTwoSaves = async (changeC: Partial<Settings>) => {
        storedSettings = { language: Language.ENGLISH };
        const store = create();
        await store.loadSettings();
        const writeA = new Subject<void>();
        const writeC = new Subject<void>();
        storage.set
            .mockReturnValueOnce(writeA.asObservable())
            .mockReturnValueOnce(writeC.asObservable());
        const savingA = store.updateSettings({ language: Language.FRENCH });
        const savingC = store.updateSettings(changeC);
        return { store, writeA, writeC, savingA, savingC };
    };

    it('hands the backup the EPG a save wrote, not the one another save still writes', async () => {
        const { store, writeA, writeC, savingA, savingC } = await startTwoSaves(
            { epgUrl: ['https://example.org/guide.xml'] }
        );

        writeA.next();
        writeA.complete();
        await expect(savingA).resolves.toBeUndefined();
        // C still runs: the store shows its EPG, the backup gets the base's.
        expect(store.epgUrl()).toEqual(['https://example.org/guide.xml']);
        expect(mirror).toHaveBeenCalledTimes(2);
        expect(mirror.mock.calls[1][0]).toMatchObject({
            language: Language.FRENCH,
            epgUrl: [],
        });
        expect(mirror.mock.calls[1][0].epgUrl).toEqual([]);

        writeC.error(new Error('write C failed'));
        await expect(savingC).rejects.toThrow('write C failed');
        expect(mirror).toHaveBeenCalledTimes(2);
        expect(store.epgUrl()).toEqual([]);
    });

    it('hands the backup the TMDB switch a save wrote, not the one another save still writes', async () => {
        const { store, writeA, writeC, savingA, savingC } = await startTwoSaves(
            { tmdb: { enabled: true } }
        );

        writeA.next();
        writeA.complete();
        await expect(savingA).resolves.toBeUndefined();
        // C still runs: the store has its switch on, the backup gets it off.
        expect(store.tmdb?.()?.enabled).toBe(true);
        expect(mirror).toHaveBeenCalledTimes(2);
        expect(mirror.mock.calls[1][0]).toMatchObject({
            language: Language.FRENCH,
            tmdb: { enabled: false },
        });

        writeC.error(new Error('write C failed'));
        await expect(savingC).rejects.toThrow('write C failed');
        expect(mirror).toHaveBeenCalledTimes(2);
    });

    it('hands the backup the EPG of a later save once it is written', async () => {
        const { writeA, writeC, savingA, savingC } = await startTwoSaves({
            epgUrl: ['https://example.org/guide.xml'],
        });

        writeA.next();
        writeA.complete();
        await expect(savingA).resolves.toBeUndefined();
        writeC.next();
        writeC.complete();
        await expect(savingC).resolves.toBeUndefined();
        expect(mirror).toHaveBeenCalledTimes(3);
        expect(mirror.mock.calls[2][0]).toMatchObject({
            language: Language.FRENCH,
            epgUrl: ['https://example.org/guide.xml'],
        });
    });

    it('never fails a save when the backup refuses or the bridge throws', async () => {
        mirror.mockImplementation(() => Promise.reject(new Error('closed')));
        const store = create();
        await store.loadSettings();
        await expect(
            store.updateSettings({ showCaptions: true })
        ).resolves.toBeUndefined();
        expect(store.storageFailure()).toBeNull();

        mirror.mockImplementation(() => {
            throw new Error('no bridge');
        });
        await expect(
            store.updateSettings({ showCaptions: false })
        ).resolves.toBeUndefined();
        expect(store.storageFailure()).toBeNull();
    });

    it('applies the settings read back on a PC with none of its own, never its own paths', async () => {
        const store = create();
        await store.loadSettings();
        expect(restoredListener).toBeDefined();
        restoredListener?.({
            showCaptions: true,
            epgEnabled: false,
            downloadFolder: 'D:/other-pc',
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(store.showCaptions()).toBe(true);
        expect(store.epgEnabled?.()).toBe(false);
        expect(store.downloadFolder?.()).not.toBe('D:/other-pc');
        expect(storage.set).toHaveBeenCalled();
        expect(updateMain).toHaveBeenCalledTimes(1);
        expect(updateMain.mock.calls[0][0]).toMatchObject({
            showCaptions: true,
        });
    });

    it('never replaces the settings this PC saved', async () => {
        storedSettings = { showCaptions: false };
        const store = create();
        await store.loadSettings();
        await expect(
            store.applyRestoredSettings({ showCaptions: true })
        ).resolves.toBe(false);
        expect(store.showCaptions()).toBe(false);
        expect(storage.set).not.toHaveBeenCalled();
        expect(updateMain).not.toHaveBeenCalled();
    });

    // C426 B (Hugo, 9 Dec 2026 at 02:30: « les titres etrangers ne sont pas
    // envoye vers l'autre pc »): « Français seul » follows the other PC.
    const settle = async () => {
        for (let i = 0; i < 6; i++)
            await new Promise((resolve) => setTimeout(resolve, 0));
    };

    it('takes « Français seul » read back from the other PC, never its other settings', async () => {
        storedSettings = { showCaptions: false, showFrenchContentOnly: true };
        const store = create();
        await store.loadSettings();
        await settle();
        mirror.mockClear();
        await expect(
            store.applyRestoredSettings({
                showCaptions: true,
                showFrenchContentOnly: false,
            })
        ).resolves.toBe(true);
        expect(store.showFrenchContentOnly?.()).toBe(false);
        expect(store.showCaptions()).toBe(false);
        expect(storage.set).toHaveBeenCalledTimes(1);
        expect(updateMain).toHaveBeenCalledTimes(1);
        expect(updateMain.mock.calls[0][0]).toEqual({
            showFrenchContentOnly: false,
        });
        // The backup gets the save, as any other one (not a start).
        expect(mirror).toHaveBeenCalledTimes(1);
        expect(mirror.mock.calls[0][1]).toBeUndefined();

        // Heard again, or of another type: nothing more.
        await expect(
            store.applyRestoredSettings({ showFrenchContentOnly: false })
        ).resolves.toBe(false);
        await expect(
            store.applyRestoredSettings({ showFrenchContentOnly: 'true' })
        ).resolves.toBe(false);
        expect(updateMain).toHaveBeenCalledTimes(1);
        expect(store.showFrenchContentOnly?.()).toBe(false);
    });

    it('a save that fails while taking « Français seul » says nothing was taken', async () => {
        storedSettings = { showFrenchContentOnly: true };
        const store = create();
        await store.loadSettings();
        await settle();
        storage.set.mockImplementation(() =>
            throwError(() => new Error('quota'))
        );
        await expect(
            store.applyRestoredSettings({ showFrenchContentOnly: false })
        ).resolves.toBe(false);
        expect(updateMain).not.toHaveBeenCalled();
    });

    it('at its start, takes « Français seul » the base read back while it was closed', async () => {
        storedSettings = { showCaptions: false, showFrenchContentOnly: true };
        mirror.mockResolvedValueOnce({ showFrenchContentOnly: false });
        const store = create();
        await store.loadSettings();
        expect(mirror.mock.calls[0][1]).toBe(true);
        await settle();
        expect(store.showFrenchContentOnly?.()).toBe(false);
        expect(store.showCaptions()).toBe(false);
        expect(updateMain).toHaveBeenCalledWith({
            showFrenchContentOnly: false,
        });
        expect(storage.set).toHaveBeenCalledTimes(1);
    });

    it('at its start, takes nothing when the base answers nothing', async () => {
        storedSettings = { showFrenchContentOnly: true };
        const store = create();
        await store.loadSettings();
        await settle();
        expect(mirror).toHaveBeenCalledTimes(1);
        expect(mirror.mock.calls[0][1]).toBe(true);
        expect(store.showFrenchContentOnly?.()).toBe(true);
        expect(storage.set).not.toHaveBeenCalled();
        expect(updateMain).not.toHaveBeenCalled();
    });

    it('ignores what is not settings, or holds only this PC’s paths', async () => {
        const store = create();
        await store.loadSettings();
        for (const restored of [null, 'x', [1], { downloadFolder: 'D:/x' }]) {
            await expect(store.applyRestoredSettings(restored)).resolves.toBe(
                false
            );
        }
        expect(storage.set).not.toHaveBeenCalled();
    });

    it('a new PC asks the base once for the settings a backup read back', async () => {
        readKept.mockResolvedValue({
            showCaptions: true,
            downloadFolder: 'D:/other-pc',
        });
        const store = create();
        await store.loadSettings();
        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(readKept).toHaveBeenCalledTimes(1);
        expect(store.showCaptions()).toBe(true);
        expect(store.downloadFolder?.()).not.toBe('D:/other-pc');
        expect(updateMain).toHaveBeenCalledTimes(1);
    });

    it('a PC with settings of its own never asks; a base that fails changes nothing', async () => {
        storedSettings = { showCaptions: false };
        const first = create();
        await first.loadSettings();
        expect(readKept).not.toHaveBeenCalled();
        injector.destroy();

        storedSettings = null;
        readKept.mockRejectedValue(new Error('closed'));
        const second = create();
        await second.loadSettings();
        await expect(second.readRestoredSettings()).resolves.toBe(false);
        expect(storage.set).not.toHaveBeenCalled();
    });

    it('stops listening when the store goes away', () => {
        create();
        injector.destroy();
        destroyed = true;
        expect(stopListening).toHaveBeenCalledTimes(1);
    });
});
