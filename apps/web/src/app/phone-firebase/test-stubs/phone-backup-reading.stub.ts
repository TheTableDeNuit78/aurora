import { InjectionToken, Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PlaylistsService, SettingsStore } from '@iptvnator/services';
import type {
    PlaylistBackupExportPayload,
    PlaylistBackupImportSummary,
} from '@iptvnator/services/playlist-backup';
import type {
    PhoneBackup,
    PhoneBackupAccount,
    readPhoneBackup,
    readPhoneHeard,
    sendPhoneLists,
    sendPhoneMarks,
} from '@iptvnator/shared/firebase-backup/phone';
import {
    Language,
    type HeardFrenchEntry,
    type PlaylistBackupEntry,
    type PlaylistBackupManifestV1,
    type XtreamPlaylistBackupEntry,
} from '@iptvnator/shared/interfaces';
import { fileURLToPath } from 'node:url';
import { of } from 'rxjs';
import type { restoreBackupText } from '../../settings/backup-file-import';
import { settingsHolding } from '../../settings/test-stubs/settings-store-holding.stub';
import type {
    PhoneFirebaseAnswer,
    PhoneFirebaseConnection,
} from '../phone-firebase';

/**
 * What `phone-firebase.spec.ts` and `phone-take-now.spec.ts` start from: a
 * Firebase that answers, a backup of one account, an app whose import and
 * export are held here. To be imported before the code it fakes, which its
 * spec loads by `import()`.
 */

export const readBackup = jest.fn<
    ReturnType<typeof readPhoneBackup>,
    Parameters<typeof readPhoneBackup>
>();
export const readHeard = jest.fn<
    ReturnType<typeof readPhoneHeard>,
    Parameters<typeof readPhoneHeard>
>();
export const sendMarks = jest.fn<
    ReturnType<typeof sendPhoneMarks>,
    Parameters<typeof sendPhoneMarks>
>();
export const sendLists = jest.fn<
    ReturnType<typeof sendPhoneLists>,
    Parameters<typeof sendPhoneLists>
>();
jest.unstable_mockModule('@iptvnator/shared/firebase-backup/phone', () => ({
    readPhoneBackup: readBackup,
    readPhoneHeard: readHeard,
    sendPhoneLists: sendLists,
    sendPhoneMarks: sendMarks,
    isRightPhoneKey: async (check: unknown, key: CryptoKey) =>
        check === 'the check' && key === KEY,
    phoneHashedSegment: async (id: string) => `hash of ${id}`,
    phoneKeyText: async (key: CryptoKey) => (key === KEY ? KEY_TEXT : ''),
    phoneKeyFrom: async (text: string) => (text === KEY_TEXT ? KEY : null),
}));
type Known = Readonly<Record<string, HeardFrenchEntry>>;
type Note = (entries: [string, HeardFrenchEntry][]) => void;
/** The phone's own listening (4.8): `pwa-pc-recent.spec.ts` tests it. */
export const listenToNewTitles = jest.fn<
    Promise<(() => Promise<void>) | null>,
    [string, Known, Note]
>();
const PwaXtreamDataSource = new InjectionToken('the phone data source');
jest.unstable_mockModule('@iptvnator/portal/xtream/data-access', () => ({
    PWA_CATALOG_RELOAD_GATE: new InjectionToken('gate'),
    PwaXtreamDataSource,
    untouched: jest.fn(),
}));
const exportBackup = jest.fn<Promise<PlaylistBackupExportPayload>, []>();
export const importText = jest.fn<
    ReturnType<typeof restoreBackupText>,
    Parameters<typeof restoreBackupText>
>();
const settingsFile = (name: string): string =>
    fileURLToPath(new URL(`../../settings/${name}.ts`, import.meta.url));
jest.unstable_mockModule(settingsFile('backup-file-export'), () => ({
    exportAppBackup: exportBackup,
}));
jest.unstable_mockModule(settingsFile('backup-file-import'), () => ({
    restoreBackupText: importText,
}));
const { connectPhoneFirebase, rereadPhoneFirebase } =
    await import('../phone-firebase');

export const DAY = Date.parse('2026-12-20T10:00:00.000Z');
export const SIGN_IN = {
    apiKey: 'fake-key',
    databaseUrl: 'https://fake-default-rtdb.firebasedatabase.app',
    email: 'hugo@example.test',
    password: 'secret-phrase',
};
export const KEY = { name: 'the key' } as unknown as CryptoKey;
const KEY_TEXT = 'the key, as text';
export const favorite = (
    id: number
): PhoneBackupAccount['children'][number] => ({
    kind: 'favorite',
    type: 'movie',
    id: String(id),
    at: DAY,
    value: { title: `Film ${id}`, added_at: '2026-12-20 10:00:00' },
});
export const account = (
    ...favorites: readonly number[]
): PhoneBackupAccount => ({
    id: 'account-1',
    at: DAY,
    value: {
        name: 'Compte 1',
        type: 'xtream',
        serverUrl: 'http://srv.example',
        username: 'hugo',
        password: 'secret',
    },
    lists: null,
    children: favorites.map(favorite),
});
export const backup = (over: Partial<PhoneBackup> = {}): PhoneBackup => ({
    key: KEY,
    accounts: [account(1)],
    deletedAccounts: new Map(),
    settings: [],
    pins: [],
    damaged: 0,
    ...over,
});

export let send: jest.Mock<Promise<unknown>, [string, RequestInit]>;
/** What the app holds: the import writes it, the export gives it. */
export let held: PlaylistBackupEntry[];
/** What he does in the app between two readings. */
export const hold = (entries: PlaylistBackupEntry[]): void => {
    held = entries;
};

/** Called once, in the `describe` of the tests that need it. */
export function eachOnAFreshPhone(): void {
    const realFetch = globalThis.fetch;

    beforeEach(() => {
        localStorage.clear();
        held = [];
        send = jest.fn((_url: string, _init: RequestInit) =>
            replied(200, {
                localId: 'uid-1',
                email: SIGN_IN.email,
                idToken: 'id-token',
                refreshToken: 'refresh-token',
                expiresIn: '3600',
            })
        );
        globalThis.fetch = send as unknown as typeof fetch;
        readBackup.mockReset().mockResolvedValue(backup());
        listenToNewTitles.mockReset().mockResolvedValue(null);
        exportBackup.mockReset().mockImplementation(async () => ({
            defaultFileName: 'backup.json',
            json: '',
            manifest: { playlists: held } as PlaylistBackupManifestV1,
        }));
        importText.mockReset().mockImplementation(async (_, json) => {
            const { playlists } = JSON.parse(json) as PlaylistBackupManifestV1;
            held = playlists;
            return restored({ imported: playlists.length });
        });
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PwaXtreamDataSource,
                    useValue: { listenToNewTitles },
                },
                {
                    provide: SettingsStore,
                    useValue: settingsHolding(() => Language.FRENCH),
                },
                {
                    // Typed by hand on the phone: another id, the same account.
                    provide: PlaylistsService,
                    useValue: {
                        getAllPlaylists: () =>
                            of([
                                { _id: 'list', url: 'http://srv.example/m3u' },
                                {
                                    _id: 'phone-1',
                                    serverUrl: 'HTTP://srv.example/',
                                    username: 'hugo',
                                },
                            ]),
                    },
                },
            ],
        });
    });

    afterEach(() => {
        globalThis.fetch = realFetch;
    });
}

export const replied = (status: number, body: unknown) =>
    Promise.resolve({
        status,
        ok: status === 200,
        text: () => Promise.resolve(JSON.stringify(body)),
    });
export const restored = (summary: Partial<PlaylistBackupImportSummary>) => ({
    freshInstall: false,
    summary: {
        imported: 0,
        merged: 0,
        skipped: 0,
        failed: 0,
        errors: [],
        ...summary,
    },
});

export const connect = (): Promise<PhoneFirebaseAnswer> =>
    connectPhoneFirebase(TestBed.inject(Injector), SIGN_IN);
export async function connected(): Promise<PhoneFirebaseConnection> {
    const answer = await connect();
    if (!answer.ok) throw new Error(answer.error);
    // As the phone's vault gives it back (4.3): a text, no password in it.
    const kept = JSON.stringify(answer.connection);
    expect(kept).toContain(KEY_TEXT);
    expect(kept).not.toContain(SIGN_IN.password);
    return JSON.parse(kept) as PhoneFirebaseConnection;
}
export const again = (connection: PhoneFirebaseConnection) =>
    rereadPhoneFirebase(TestBed.inject(Injector), SIGN_IN, connection);
export const importedFile = (call = 0): PlaylistBackupManifestV1 =>
    JSON.parse(importText.mock.calls[call][1]) as PlaylistBackupManifestV1;
export const favoritesHeld = (): number[] =>
    (held[0] as XtreamPlaylistBackupEntry).userState.favorites.map(
        ({ xtreamId }) => xtreamId
    );
