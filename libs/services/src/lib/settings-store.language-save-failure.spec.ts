import { EpgPreferencesService } from './epg-preferences.service';
import { EpgSourceSettingsService } from './epg-source-settings.service';
import { type DestroyableInjector, Injector } from '@angular/core';
import { StorageMap } from '@ngx-pwa/local-storage';
import { of, Subject } from 'rxjs';
import { Language, STORE_KEY } from '@iptvnator/shared/interfaces';
import { SettingsStore } from './settings-store.service';
import { PREFERRED_LANGUAGE_STORAGE_KEY } from './app-language-hint';

// A failed settings write leaves the screen in its language (Settings and a
// backup restore switch it only after a save). TMDB, the age ratings and the
// downloads read the store's language at once, so once no language save is
// running the store holds the base's language (the one the app opened in
// while nothing was read from or written to the base).
describe('SettingsStore language after a failed save', () => {
    let injector: DestroyableInjector;
    let storage: {
        get: jest.Mock;
        set: jest.Mock;
    };
    let consoleError: jest.SpyInstance;

    beforeEach(() => {
        storage = {
            get: jest.fn(() => of(null)),
            set: jest.fn(() => of(undefined)),
        };
        consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        injector = Injector.create({
            providers: [
                EpgPreferencesService,
                SettingsStore,
                EpgSourceSettingsService,
                {
                    provide: StorageMap,
                    useValue: storage,
                },
            ],
        });
    });

    afterEach(() => {
        injector.destroy();
        consoleError.mockRestore();
        localStorage.removeItem(PREFERRED_LANGUAGE_STORAGE_KEY);
    });

    /** A store that read English from the base (it opened in French). */
    const loadEnglish = async () => {
        storage.get.mockReturnValueOnce(of({ language: Language.ENGLISH }));
        const store = injector.get(SettingsStore);
        // Not read yet: the app opened in French (no hint), so English
        // below can only come from the base.
        expect(store.language()).toBe(Language.FRENCH);
        await store.loadSettings();
        expect(store.language()).toBe(Language.ENGLISH);
        return store;
    };

    /** A store with nothing in the base, opened in English (the language hint). */
    const loadNothingSavedInEnglish = async () => {
        localStorage.setItem(PREFERRED_LANGUAGE_STORAGE_KEY, Language.ENGLISH);
        const store = injector.get(SettingsStore);
        await store.loadSettings();
        expect(store.language()).toBe(Language.ENGLISH);
        return store;
    };

    const failNextWrite = () =>
        storage.set.mockImplementationOnce(() => {
            throw new Error('quota exceeded');
        });

    /** The next write, held until the test settles it. */
    const holdNextWrite = () => {
        const write = new Subject<void>();
        storage.set.mockReturnValueOnce(write.asObservable());
        return write;
    };

    it('keeps the other changes of a failed save in memory', async () => {
        const store = await loadEnglish();
        failNextWrite();

        await expect(
            store.updateSettings({
                language: Language.FRENCH,
                showCaptions: true,
            })
        ).rejects.toThrow('quota exceeded');

        expect(store.language()).toBe(Language.ENGLISH);
        expect(store.getSettings().showCaptions).toBe(true);
        expect(store.storageFailure()).toBe('save');
    });

    it("a failed save without a language never brings back another save's unsaved language", async () => {
        const store = await loadEnglish();
        const writeA = holdNextWrite();
        const writeB = holdNextWrite();
        const savingA = store.updateSettings({ language: Language.FRENCH });
        const savingB = store.updateSettings({ showCaptions: true });

        writeA.error(new Error('write A failed'));
        await expect(savingA).rejects.toThrow('write A failed');
        expect(store.language()).toBe(Language.ENGLISH);

        writeB.error(new Error('write B failed'));
        await expect(savingB).rejects.toThrow('write B failed');
        expect(store.language()).toBe(Language.ENGLISH);
        expect(store.storageFailure()).toBe('save');
    });

    it('overlapping language saves: the language goes back only once none is running, to the saved one', async () => {
        const store = await loadEnglish();
        const writeA = holdNextWrite();
        const writeB = holdNextWrite();
        const savingA = store.updateSettings({ language: Language.FRENCH });
        const savingB = store.updateSettings({
            language: Language.FRENCH,
            showCaptions: true,
        });

        writeA.error(new Error('write A failed'));
        await expect(savingA).rejects.toThrow('write A failed');
        // B still writes French: A's failure must not undo it yet.
        expect(store.language()).toBe(Language.FRENCH);

        writeB.error(new Error('write B failed'));
        await expect(savingB).rejects.toThrow('write B failed');
        expect(store.language()).toBe(Language.ENGLISH);
    });

    it('a later language save that succeeds after an earlier one failed keeps its language', async () => {
        const store = await loadEnglish();
        const writeA = holdNextWrite();
        const writeB = holdNextWrite();
        const savingA = store.updateSettings({ language: Language.FRENCH });
        const savingB = store.updateSettings({
            language: Language.FRENCH,
            showCaptions: true,
        });

        writeA.error(new Error('write A failed'));
        await expect(savingA).rejects.toThrow('write A failed');
        expect(store.language()).toBe(Language.FRENCH);
        expect(store.storageFailure()).toBe('save');
        writeB.next();
        writeB.complete();

        await expect(savingB).resolves.toBeUndefined();
        expect(store.language()).toBe(Language.FRENCH);
        expect(store.storageFailure()).toBeNull();
        expect(storage.set).toHaveBeenLastCalledWith(
            STORE_KEY.Settings,
            expect.objectContaining({ language: Language.FRENCH })
        );
        expect(storage.set).toHaveBeenCalledTimes(2);
        expect(storage.set).toHaveBeenNthCalledWith(
            2,
            STORE_KEY.Settings,
            expect.objectContaining({
                language: Language.FRENCH,
                showCaptions: true,
            })
        );
    });

    it('with nothing saved yet, a failed save returns to the language the app opened in', async () => {
        const store = await loadNothingSavedInEnglish();
        failNextWrite();

        await expect(
            store.updateSettings({ language: Language.FRENCH })
        ).rejects.toThrow('quota exceeded');

        expect(store.language()).toBe(Language.ENGLISH);
        expect(store.storageFailure()).toBe('save');
    });

    it('a failed save returns to the last saved language, not the one read at start', async () => {
        const store = await loadEnglish();
        await store.updateSettings({ language: Language.FRENCH });
        failNextWrite();

        await expect(
            store.updateSettings({ language: Language.ENGLISH })
        ).rejects.toThrow('quota exceeded');

        expect(store.language()).toBe(Language.FRENCH);
        expect(store.storageFailure()).toBe('save');
        expect(storage.set).toHaveBeenCalledWith(
            STORE_KEY.Settings,
            expect.objectContaining({ language: Language.FRENCH })
        );
        expect(storage.set).toHaveBeenLastCalledWith(
            STORE_KEY.Settings,
            expect.objectContaining({ language: Language.ENGLISH })
        );
    });

    it('with nothing saved yet, overlapping failed saves return to the language the app opened in', async () => {
        const store = await loadNothingSavedInEnglish();
        const writeA = holdNextWrite();
        const writeB = holdNextWrite();
        const savingA = store.updateSettings({ language: Language.FRENCH });
        const savingB = store.updateSettings({
            language: Language.FRENCH,
            showCaptions: true,
        });

        writeA.error(new Error('quota exceeded'));
        await expect(savingA).rejects.toThrow('quota exceeded');
        writeB.error(new Error('quota exceeded'));
        await expect(savingB).rejects.toThrow('quota exceeded');

        expect(store.language()).toBe(Language.ENGLISH);
        expect(store.storageFailure()).toBe('save');
    });

    it('a save without a language that lands after a failed language save keeps the app on the language it wrote', async () => {
        const store = await loadEnglish();
        const writeA = holdNextWrite();
        const writeB = holdNextWrite();
        const savingA = store.updateSettings({ language: Language.FRENCH });
        const savingB = store.updateSettings({ showCaptions: true });

        writeA.error(new Error('write A failed'));
        await expect(savingA).rejects.toThrow('write A failed');
        expect(store.language()).toBe(Language.ENGLISH);
        writeB.next();
        writeB.complete();
        await expect(savingB).resolves.toBeUndefined();

        expect(storage.set).toHaveBeenLastCalledWith(
            STORE_KEY.Settings,
            expect.objectContaining({
                language: Language.FRENCH,
                showCaptions: true,
            })
        );
        expect(store.language()).toBe(Language.FRENCH);
        expect(store.storageFailure()).toBeNull();
    });

    it('a language save that fails before an earlier one succeeds leaves the store on the written language', async () => {
        const store = await loadEnglish();
        const writeA = holdNextWrite();
        const writeB = holdNextWrite();
        const savingA = store.updateSettings({ language: Language.FRENCH });
        const savingB = store.updateSettings({
            language: Language.FRENCH,
            showCaptions: true,
        });

        writeB.error(new Error('write B failed'));
        await expect(savingB).rejects.toThrow('write B failed');
        expect(store.language()).toBe(Language.FRENCH);
        writeA.next();
        writeA.complete();
        await expect(savingA).resolves.toBeUndefined();

        expect(storage.set).toHaveBeenNthCalledWith(
            1,
            STORE_KEY.Settings,
            expect.objectContaining({ language: Language.FRENCH })
        );
        expect(storage.set).toHaveBeenCalledTimes(2);
        expect(storage.set).toHaveBeenNthCalledWith(
            2,
            STORE_KEY.Settings,
            expect.objectContaining({
                language: Language.FRENCH,
                showCaptions: true,
            })
        );
        expect(store.language()).toBe(Language.FRENCH);
    });

    it('an earlier language save that fails after a later one succeeded keeps the written language', async () => {
        const store = await loadEnglish();
        const writeA = holdNextWrite();
        const writeB = holdNextWrite();
        const savingA = store.updateSettings({ language: Language.FRENCH });
        const savingB = store.updateSettings({
            language: Language.FRENCH,
            showCaptions: true,
        });

        writeB.next();
        writeB.complete();
        await expect(savingB).resolves.toBeUndefined();
        expect(store.language()).toBe(Language.FRENCH);
        writeA.error(new Error('write A failed'));
        await expect(savingA).rejects.toThrow('write A failed');

        expect(store.language()).toBe(Language.FRENCH);
        expect(storage.set).toHaveBeenCalledTimes(2);
        expect(storage.set).toHaveBeenNthCalledWith(
            2,
            STORE_KEY.Settings,
            expect.objectContaining({
                language: Language.FRENCH,
                showCaptions: true,
            })
        );
        expect(store.getSettings().showCaptions).toBe(true);
    });

    it('a language save that throws before writing never blocks the language from going back', async () => {
        const store = await loadEnglish();
        jest.spyOn(store, 'getSettings').mockImplementationOnce(() => {
            throw new Error('settings read failed');
        });
        await expect(
            store.updateSettings({ language: Language.FRENCH })
        ).rejects.toThrow('settings read failed');
        expect(storage.set).not.toHaveBeenCalled();

        failNextWrite();
        await expect(
            store.updateSettings({ language: Language.FRENCH })
        ).rejects.toThrow('quota exceeded');

        expect(store.language()).toBe(Language.ENGLISH);
    });

    it('a language save that throws after writing settles its language only once', async () => {
        const store = await loadEnglish();
        const readSettings = store.getSettings.bind(store);
        // The save reads its settings once; the copy for the backup,
        // made after the write and the language settled, throws.
        jest.spyOn(store, 'getSettings').mockImplementationOnce(() =>
            Object.defineProperty({ ...readSettings() }, 'showCaptions', {
                enumerable: true,
                get: () => {
                    throw new Error('settings read failed');
                },
            })
        );
        await expect(
            store.updateSettings({ language: Language.FRENCH })
        ).rejects.toThrow('settings read failed');
        expect(storage.set).toHaveBeenCalledTimes(1);

        failNextWrite();
        await expect(
            store.updateSettings({ language: Language.ENGLISH })
        ).rejects.toThrow('quota exceeded');

        expect(store.language()).toBe(Language.FRENCH);
    });
});
