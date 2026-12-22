import { EpgPreferencesService } from './epg-preferences.service';
import { EpgSourceSettingsService } from './epg-source-settings.service';
import { type DestroyableInjector, Injector } from '@angular/core';
import { StorageMap } from '@ngx-pwa/local-storage';
import { Observable, of, Subject } from 'rxjs';
import { Language, Settings } from '@iptvnator/shared/interfaces';
import { SettingsStore } from './settings-store.service';

const GUIDE = 'https://example.org/guide.xml';

/**
 * 3R-EPG-RATE-PUIS-REUSSI-VIDE (Hugo, 7 Dec 2026 at 04:56-04:58: « chaque
 * défaut ou doute, même non bloquant, se corrige »): when two saves overlap,
 * the EPG in the store, the EPG in the base and the « not saved » flag always
 * agree, whichever save ends first. Saves have no queue.
 */
describe('SettingsStore EPG when two saves overlap', () => {
    let storedSettings: Partial<Settings> | null;
    let injector: DestroyableInjector | undefined;
    let storage: Pick<StorageMap, 'backingEngine'> & {
        get: jest.Mock<Observable<unknown>, [key: string]>;
        set: jest.Mock<Observable<undefined>, Parameters<StorageMap['set']>>;
    };
    let hadBridge: boolean;
    let originalBridge: typeof window.electron;
    let mirror: jest.Mock;
    let synchronize: jest.SpyInstance;
    let consoleError: jest.SpyInstance;

    const create = () => {
        injector = Injector.create({
            providers: [
                EpgPreferencesService,
                SettingsStore,
                EpgSourceSettingsService,
                { provide: StorageMap, useValue: storage },
            ],
        });
        synchronize = jest
            .spyOn(injector.get(EpgSourceSettingsService), 'synchronize')
            .mockResolvedValue(undefined);
        return injector.get(SettingsStore);
    };

    beforeEach(() => {
        storedSettings = { language: Language.ENGLISH };
        storage = {
            // « memory »: the store writes through storage.set (the IndexedDB path ends in the same written()/failed()).
            backingEngine: 'memory',
            get: jest.fn<Observable<unknown>, [key: string]>(() =>
                of(storedSettings)
            ),
            set: jest.fn<Observable<undefined>, Parameters<StorageMap['set']>>(
                () => of(undefined)
            ),
        };
        hadBridge = Object.prototype.hasOwnProperty.call(window, 'electron');
        originalBridge = window.electron;
        mirror = jest.fn(() => Promise.resolve());
        consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        window.electron = {
            ...originalBridge,
            setEpgEnabled: jest.fn(() => Promise.resolve()),
            updateSettings: jest.fn(() => Promise.resolve()),
            firebaseBackupMirrorSettings: mirror,
            firebaseBackupReadSettings: jest.fn(() => Promise.resolve({})),
            onFirebaseBackupSettingsRestored: jest.fn(() => jest.fn()),
        } as typeof window.electron;
    });

    afterEach(() => {
        injector?.destroy();
        injector = undefined;
        if (hadBridge) window.electron = originalBridge;
        else Reflect.deleteProperty(window, 'electron');
        consoleError.mockRestore();
    });

    /**
     * A store loaded from a base without EPG, then two held saves: C changes
     * the EPG (`epgChange`, the guide list by default), A the language; C
     * starts first when `firstSave` is 'epg'.
     */
    const startSaves = async (
        firstSave: 'epg' | 'language',
        epgChange: Partial<Settings> = { epgUrl: [GUIDE] }
    ) => {
        const epgFirst = firstSave === 'epg';
        const store = create();
        await store.loadSettings();
        expect(store.storageFailure()).toBeNull();
        expect(store.epgUrl()).toEqual([]);
        expect(consoleError).not.toHaveBeenCalled();
        synchronize.mockClear();
        const writeEpg = new Subject<undefined>();
        const writeLanguage = new Subject<undefined>();
        const [first, second] = epgFirst
            ? [writeEpg, writeLanguage]
            : [writeLanguage, writeEpg];
        storage.set
            .mockReturnValueOnce(first.asObservable())
            .mockReturnValueOnce(second.asObservable());
        const startEpg = () => store.updateSettings(epgChange);
        const startLanguage = () =>
            store.updateSettings({ language: Language.FRENCH });
        let savingEpg: Promise<void>;
        let savingLanguage: Promise<void>;
        if (epgFirst) {
            savingEpg = startEpg();
            savingLanguage = startLanguage();
        } else {
            savingLanguage = startLanguage();
            savingEpg = startEpg();
        }
        return { store, writeEpg, writeLanguage, savingEpg, savingLanguage };
    };

    it('a failed EPG save does not hide the EPG a later save writes', async () => {
        const { store, writeEpg, writeLanguage, savingEpg, savingLanguage } =
            await startSaves('epg');

        writeEpg.error(new Error('write C failed'));
        await expect(savingEpg).rejects.toThrow('write C failed');
        expect(store.epgUrl()).toEqual([GUIDE]);
        expect(store.storageFailure()).toBe('save');
        expect(synchronize).not.toHaveBeenCalled();
        writeLanguage.next(undefined);
        writeLanguage.complete();
        await expect(savingLanguage).resolves.toBeUndefined();

        expect(store.epgUrl()).toEqual([GUIDE]);
        expect(store.storageFailure()).toBeNull();
        expect(storage.set.mock.calls[1][1]).toMatchObject({
            epgUrl: [GUIDE],
        });
        expect(storage.set).toHaveBeenCalledTimes(2);
        expect(storage.set.mock.calls[1][1]).toMatchObject({
            language: Language.FRENCH,
        });
        expect(
            mirror.mock.calls[mirror.mock.calls.length - 1][0]
        ).toMatchObject({ epgUrl: [GUIDE] });
        expect(
            mirror.mock.calls[mirror.mock.calls.length - 1][0]
        ).toMatchObject({ language: Language.FRENCH });
        expect(synchronize).toHaveBeenCalledWith([GUIDE]);
        expect(synchronize.mock.calls).toEqual([[[GUIDE]]]);
        expect(consoleError.mock.calls).toEqual([
            [
                'Failed to save settings:',
                expect.objectContaining({ message: 'write C failed' }),
            ],
        ]);
        // The load, then A's write: C's failure hands nothing to the backup.
        expect(mirror).toHaveBeenCalledTimes(2);
    });

    it('an EPG save that fails after a later save wrote it keeps its EPG, not flagged', async () => {
        const { store, writeEpg, writeLanguage, savingEpg, savingLanguage } =
            await startSaves('epg');

        writeLanguage.next(undefined);
        writeLanguage.complete();
        await expect(savingLanguage).resolves.toBeUndefined();
        expect(synchronize).toHaveBeenCalledWith([GUIDE]);
        expect(store.storageFailure()).toBeNull();
        writeEpg.error(new Error('write C failed'));
        await expect(savingEpg).rejects.toThrow('write C failed');

        expect(store.epgUrl()).toEqual([GUIDE]);
        expect(store.storageFailure()).toBeNull();
        expect(synchronize.mock.calls).toEqual([[[GUIDE]]]);
        expect(consoleError.mock.calls).toEqual([
            [
                'Failed to save settings:',
                expect.objectContaining({ message: 'write C failed' }),
            ],
        ]);
        // The load, then A's write: C's failure hands nothing to the backup.
        expect(mirror).toHaveBeenCalledTimes(2);
    });

    it('two failed saves leave no EPG the base never had, the EPG save failing first', async () => {
        const { store, writeEpg, writeLanguage, savingEpg, savingLanguage } =
            await startSaves('epg');

        writeEpg.error(new Error('write C failed'));
        await expect(savingEpg).rejects.toThrow('write C failed');
        writeLanguage.error(new Error('write A failed'));
        await expect(savingLanguage).rejects.toThrow('write A failed');

        expect(store.epgUrl()).toEqual([]);
        expect(store.storageFailure()).toBe('save');
        expect(synchronize).not.toHaveBeenCalled();
        expect(consoleError.mock.calls).toEqual([
            [
                'Failed to save settings:',
                expect.objectContaining({ message: 'write C failed' }),
            ],
            [
                'Failed to save settings:',
                expect.objectContaining({ message: 'write A failed' }),
            ],
        ]);
    });

    it('two failed saves leave no EPG the base never had, the later save failing first', async () => {
        const { store, writeEpg, writeLanguage, savingEpg, savingLanguage } =
            await startSaves('epg');

        writeLanguage.error(new Error('write A failed'));
        await expect(savingLanguage).rejects.toThrow('write A failed');
        expect(store.epgUrl()).toEqual([GUIDE]);
        expect(store.storageFailure()).toBe('save');
        writeEpg.error(new Error('write C failed'));
        await expect(savingEpg).rejects.toThrow('write C failed');

        expect(store.epgUrl()).toEqual([]);
        expect(store.storageFailure()).toBe('save');
        expect(synchronize).not.toHaveBeenCalled();
        expect(consoleError.mock.calls).toEqual([
            [
                'Failed to save settings:',
                expect.objectContaining({ message: 'write A failed' }),
            ],
            [
                'Failed to save settings:',
                expect.objectContaining({ message: 'write C failed' }),
            ],
        ]);
    });

    it('an earlier save that writes after a later EPG save failed puts the EPG back and stays not saved', async () => {
        const { store, writeEpg, writeLanguage, savingEpg, savingLanguage } =
            await startSaves('language');

        writeEpg.error(new Error('write C failed'));
        await expect(savingEpg).rejects.toThrow('write C failed');
        expect(store.storageFailure()).toBe('save');
        expect(store.epgUrl()).toEqual([GUIDE]);
        writeLanguage.next(undefined);
        writeLanguage.complete();
        await expect(savingLanguage).resolves.toBeUndefined();

        expect(store.epgUrl()).toEqual([]);
        expect(store.storageFailure()).toBe('save');
        expect(synchronize).not.toHaveBeenCalled();
        expect(consoleError.mock.calls).toEqual([
            [
                'Failed to save settings:',
                expect.objectContaining({ message: 'write C failed' }),
            ],
        ]);
    });

    it('an earlier save that writes after a later EPG save wrote puts the EPG back and is not saved', async () => {
        const { store, writeEpg, writeLanguage, savingEpg, savingLanguage } =
            await startSaves('language');
        writeEpg.next(undefined);
        writeEpg.complete();
        await expect(savingEpg).resolves.toBeUndefined();
        expect(store.epgUrl()).toEqual([GUIDE]);
        expect(store.storageFailure()).toBeNull();
        expect(synchronize.mock.calls).toEqual([[[GUIDE]]]);
        writeLanguage.next(undefined);
        writeLanguage.complete();
        await expect(savingLanguage).resolves.toBeUndefined();

        expect(store.epgUrl()).toEqual([]);
        expect(store.storageFailure()).toBe('save');
        expect(synchronize.mock.calls).toEqual([[[GUIDE]], [[]]]);
        expect(consoleError).not.toHaveBeenCalled();
        expect(storage.set).toHaveBeenCalledTimes(2);
    });

    it('an earlier save that writes last, after a later save cleared the failure, brings not saved back', async () => {
        const store = create();
        await store.loadSettings();
        synchronize.mockClear();
        const writeX = new Subject<undefined>();
        const writeEpg = new Subject<undefined>();
        const writeA = new Subject<undefined>();
        storage.set
            .mockReturnValueOnce(writeX.asObservable())
            .mockReturnValueOnce(writeEpg.asObservable())
            .mockReturnValueOnce(writeA.asObservable());
        const savingX = store.updateSettings({ language: Language.FRENCH });
        const savingEpg = store.updateSettings({ epgUrl: [GUIDE] });
        const savingA = store.updateSettings({ language: Language.ENGLISH });

        writeEpg.error(new Error('write C failed'));
        await expect(savingEpg).rejects.toThrow('write C failed');
        expect(store.storageFailure()).toBe('save');
        expect(store.epgUrl()).toEqual([GUIDE]);
        expect(synchronize).not.toHaveBeenCalled();
        writeA.next(undefined);
        writeA.complete();
        await expect(savingA).resolves.toBeUndefined();
        expect(store.storageFailure()).toBeNull();
        expect(store.epgUrl()).toEqual([GUIDE]);
        expect(synchronize.mock.calls).toEqual([[[GUIDE]]]);
        writeX.next(undefined);
        writeX.complete();
        await expect(savingX).resolves.toBeUndefined();

        expect(store.epgUrl()).toEqual([]);
        expect(store.storageFailure()).toBe('save');
        expect(store.language()).toBe(Language.FRENCH);
        expect(synchronize.mock.calls).toEqual([[[GUIDE]], [[]]]);
        expect(consoleError.mock.calls).toEqual([
            [
                'Failed to save settings:',
                expect.objectContaining({ message: 'write C failed' }),
            ],
        ]);
        expect(storage.set).toHaveBeenCalledTimes(3);
    });

    it('an EPG save that throws after its write keeps the EPG the base holds, still not saved', async () => {
        const store = create();
        await store.loadSettings();
        synchronize.mockClear();
        const readSettings = store.getSettings.bind(store);
        // The save reads its settings once; the copy for the backup, made
        // after the write, throws.
        jest.spyOn(store, 'getSettings').mockImplementationOnce(() =>
            Object.defineProperty({ ...readSettings() }, 'showCaptions', {
                enumerable: true,
                get: () => {
                    throw new Error('settings read failed');
                },
            })
        );

        await expect(store.updateSettings({ epgUrl: [GUIDE] })).rejects.toThrow(
            'settings read failed'
        );
        expect(storage.set).toHaveBeenCalledTimes(1);
        expect(storage.set.mock.calls[0][1]).toHaveProperty('epgUrl', [GUIDE]);
        expect(store.epgUrl()).toEqual([GUIDE]);
        expect(store.storageFailure()).toBe('save');
        expect(synchronize).not.toHaveBeenCalled();
        expect(consoleError.mock.calls).toEqual([
            [
                'Failed to save settings:',
                expect.objectContaining({ message: 'settings read failed' }),
            ],
        ]);
    });

    it('an EPG save whose epgEnabled getter throws inside written() puts the EPG of before back, still not saved', async () => {
        const store = create();
        await store.loadSettings();
        synchronize.mockClear();
        const readSettings = store.getSettings.bind(store);
        // The save reads its settings once; written() reads epgEnabled,
        // after the write.
        jest.spyOn(store, 'getSettings').mockImplementationOnce(() =>
            Object.defineProperty({ ...readSettings() }, 'epgEnabled', {
                enumerable: true,
                get: () => {
                    throw new Error('settings read failed');
                },
            })
        );

        await expect(store.updateSettings({ epgUrl: [GUIDE] })).rejects.toThrow(
            'settings read failed'
        );
        expect(storage.set).toHaveBeenCalledTimes(1);
        expect(storage.set.mock.calls[0][1]).toHaveProperty('epgUrl', [GUIDE]);
        expect(store.epgUrl()).toEqual([]);
        expect(store.storageFailure()).toBe('save');
        expect(synchronize).not.toHaveBeenCalled();
        expect(consoleError.mock.calls).toEqual([
            [
                'Failed to save settings:',
                expect.objectContaining({ message: 'settings read failed' }),
            ],
        ]);
    });

    it('an EPG save whose epgUrl getter throws inside written() puts the EPG of before back, still not saved', async () => {
        const store = create();
        await store.loadSettings();
        synchronize.mockClear();
        const readSettings = store.getSettings.bind(store);
        // The save reads its settings once; written() reads epgUrl
        // first, after the write.
        jest.spyOn(store, 'getSettings').mockImplementationOnce(() =>
            Object.defineProperty({ ...readSettings() }, 'epgUrl', {
                enumerable: true,
                get: () => {
                    throw new Error('settings read failed');
                },
            })
        );

        await expect(store.updateSettings({ epgUrl: [GUIDE] })).rejects.toThrow(
            'settings read failed'
        );
        expect(storage.set).toHaveBeenCalledTimes(1);
        expect(store.epgUrl()).toEqual([]);
        expect(store.storageFailure()).toBe('save');
        expect(synchronize).not.toHaveBeenCalled();
        expect(consoleError.mock.calls).toEqual([
            [
                'Failed to save settings:',
                expect.objectContaining({ message: 'settings read failed' }),
            ],
        ]);
    });

    it('a failed save that turns the EPG off keeps it off once a later save writes', async () => {
        const { store, writeEpg, writeLanguage, savingEpg, savingLanguage } =
            await startSaves('epg', { epgEnabled: false });
        writeEpg.error(new Error('write C failed'));
        await expect(savingEpg).rejects.toThrow('write C failed');
        expect(store.epgEnabled?.()).toBe(false);
        expect(store.storageFailure()).toBe('save');
        expect(injector?.get(EpgPreferencesService).enabled()).toBe(true);
        writeLanguage.next(undefined);
        writeLanguage.complete();
        await expect(savingLanguage).resolves.toBeUndefined();

        expect(store.epgEnabled?.()).toBe(false);
        expect(injector?.get(EpgPreferencesService).enabled()).toBe(false);
        expect(store.storageFailure()).toBeNull();
        expect(storage.set).toHaveBeenCalledTimes(2);
        expect(storage.set.mock.calls[1][1]).toMatchObject({
            epgEnabled: false,
            language: Language.FRENCH,
        });
        expect(synchronize).not.toHaveBeenCalled();
        expect(
            mirror.mock.calls[mirror.mock.calls.length - 1][0]
        ).toMatchObject({ epgEnabled: false, language: Language.FRENCH });
        // The load, then A's write: C's failure hands nothing to the backup.
        expect(mirror).toHaveBeenCalledTimes(2);
        expect(consoleError.mock.calls).toEqual([
            [
                'Failed to save settings:',
                expect.objectContaining({ message: 'write C failed' }),
            ],
        ]);
    });

    it('two failed saves bring the EPG switch back to the one the base holds', async () => {
        const { store, writeEpg, writeLanguage, savingEpg, savingLanguage } =
            await startSaves('epg', { epgEnabled: false });
        writeEpg.error(new Error('write C failed'));
        await expect(savingEpg).rejects.toThrow('write C failed');
        expect(store.epgEnabled?.()).toBe(false);
        writeLanguage.error(new Error('write A failed'));
        await expect(savingLanguage).rejects.toThrow('write A failed');

        expect(store.epgEnabled?.()).toBe(true);
        expect(injector?.get(EpgPreferencesService).enabled()).toBe(true);
        expect(store.storageFailure()).toBe('save');
        expect(storage.set).toHaveBeenCalledTimes(2);
        expect(synchronize).not.toHaveBeenCalled();
        // The load only: neither failure hands anything to the backup.
        expect(mirror).toHaveBeenCalledTimes(1);
        expect(consoleError.mock.calls).toEqual([
            [
                'Failed to save settings:',
                expect.objectContaining({ message: 'write C failed' }),
            ],
            [
                'Failed to save settings:',
                expect.objectContaining({ message: 'write A failed' }),
            ],
        ]);
    });
});
