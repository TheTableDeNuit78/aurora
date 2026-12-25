import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_APP_LANGUAGE } from '@iptvnator/shared/interfaces/language';
import { appTranslationDirectory } from './app-icon';

/**
 * The texts of the native dialogs (file pickers, the local EPG prompt), in
 * Aurora's language: its interface is French only (Hugo, 17 Nov 2026 at
 * 01:28: « Il faudrait que le français se lance au démarrage, qu'il n'y ait
 * pas de problème, qu'il manque pas des mots »). They live in the `NATIVE`
 * block of the translation files, beside `APP_MENU` and `TRAY`, so the
 * « nothing missing » guards (check-drift, french-only.spec.ts) cover them.
 */
export interface NativeStrings {
    selectDownloadFolder: string;
    /** « Mes fichiers »: the folder whose films and series Aurora shows. */
    addLibraryFolder: string;
    /** Idea 145: the folder the films go to, then the lost file (`{{name}}`). */
    moveDownloads: string;
    findDownload: string;
    playlistFiles: string;
    allFiles: string;
    localEpgTitle: string;
    localEpgMessage: string;
    /** `{{path}}` is replaced by the file's path. */
    localEpgDetail: string;
    allow: string;
    cancel: string;
    /** 4-24: the base set aside at startup (`{{path}}`: its folder). */
    databaseUnreadableMessage: string;
    databaseMigrationFailedMessage: string;
    databaseSetAsideDetail: string;
    /** 4-24: a base to replace that could not be kept (`{{path}}`). */
    databaseNotKeptMessage: string;
    databaseNotKeptDetail: string;
    /** 4-24 b: a base of a newer Aurora — the question, then where it went. */
    databaseTooRecentMessage: string;
    databaseTooRecentDetail: string;
    databaseStartFresh: string;
    /** 4-24 d: `{{date}}` is the day the copy was taken. */
    databaseTooRecentRestore: string;
    databaseTooRecentSetAsideMessage: string;
    /** Once taken back: the same day, and the newer base's folder. */
    databaseRestoredMessage: string;
    databaseRestoredDetail: string;
    /**
     * 4-24 c: a damaged base rebuilt at startup (`{{path}}`: the folder of
     * the damaged one; `{{what}}`: his tables a damaged page cut).
     */
    databaseRebuiltMessage: string;
    databaseRebuiltDetail: string;
    databaseRebuiltPartialDetail: string;
    databaseOwnFavorites: string;
    databaseOwnHistory: string;
    databaseOwnSources: string;
    databaseOwnDownloads: string;
    databaseOwnSettings: string;
    /** Idea 200: the window that stopped, or no longer answers. */
    windowUnresponsiveMessage: string;
    windowUnresponsiveDetail: string;
    windowWait: string;
    windowFallenMessage: string;
    windowFallenDetail: string;
    windowRestart: string;
    ok: string;
    quit: string;
}

/** The texts IPTVnator wrote in the code: the fallback of a missing key. */
export const ENGLISH_NATIVE_STRINGS: NativeStrings = {
    selectDownloadFolder: 'Select Download Folder',
    addLibraryFolder: 'Which folder holds your films and series?',
    moveDownloads: 'Move to which folder?',
    findDownload: 'Find “{{name}}”',
    playlistFiles: 'Playlists',
    allFiles: 'All Files',
    localEpgTitle: 'Allow local EPG file?',
    localEpgMessage: 'Read this file as an EPG source?',
    localEpgDetail:
        '{{path}}\n\nAurora will read the XMLTV guide data in this file. Only allow files you added yourself.',
    allow: 'Allow',
    cancel: 'Cancel',
    databaseUnreadableMessage: 'Your database could not be read',
    databaseMigrationFailedMessage: 'Your database could not be updated',
    databaseSetAsideDetail:
        'Aurora set it aside as it was, with its companion files, in:\n{{path}}\n\nIt starts again from a fresh database. If the Firebase backup is on, your accounts and what it keeps of them come back on their own.',
    databaseNotKeptMessage: 'Aurora cannot start',
    databaseNotKeptDetail:
        'Your database had to be replaced, and it could not be set aside: Aurora leaves it as it is rather than risk losing it. It is in:\n{{path}}\n\nMost often the disk is full or another program holds the file: free some space or close that program, then start Aurora again.',
    databaseTooRecentMessage: 'Your data comes from a newer version of Aurora',
    databaseTooRecentDetail:
        'This version cannot use it without risking damage to it: nothing was written to it. Quit, then start the newer version to find it again. Or start again from a fresh database: yours is kept as it is, in a folder beside it.',
    databaseStartFresh: 'Start from a fresh database',
    databaseTooRecentRestore: 'Take back your data of {{date}}',
    databaseTooRecentSetAsideMessage:
        'Your data from the newer version of Aurora is kept aside',
    databaseRestoredMessage: 'Your data of {{date}} is back',
    databaseRestoredDetail:
        "Your sources, your favourites and your history came back. Your sources' catalogue and guide load again: give them a moment.\n\nThe data of the newer version is kept as it was, with its companion files, in:\n{{path}}",
    databaseRebuiltMessage: 'Your database was damaged: Aurora rebuilt it',
    databaseRebuiltDetail:
        "Everything of yours was read back. Anything missing from your sources' catalogue or guide comes back with their next update. The damaged database is kept as it was, in:\n{{path}}",
    databaseRebuiltPartialDetail:
        'Part of {{what}} could not be read back; everything else came back. If the Firebase backup is on, what it keeps comes back on its own. The damaged database is kept as it was, in:\n{{path}}',
    databaseOwnFavorites: 'your favourites',
    databaseOwnHistory: 'your history and where you stopped',
    databaseOwnSources: 'your sources',
    databaseOwnDownloads: 'your downloads',
    databaseOwnSettings: 'your settings',
    windowUnresponsiveMessage: 'Aurora is not responding',
    windowUnresponsiveDetail:
        'You can wait for it, or restart it: it comes back to the same page.',
    windowWait: 'Wait',
    windowFallenMessage: 'Aurora cannot reopen its window',
    windowFallenDetail:
        'It stopped several times in a row. Restart Aurora: your data is kept.',
    windowRestart: 'Restart',
    ok: 'OK',
    quit: 'Quit',
};

/** The four words of the right-click menu of a text field (`app.ts`). */
export interface EditMenuStrings {
    cut: string;
    copy: string;
    paste: string;
    selectAll: string;
}

export const ENGLISH_EDIT_MENU_STRINGS: EditMenuStrings = {
    cut: 'Cut',
    copy: 'Copy',
    paste: 'Paste',
    selectAll: 'Select All',
};

/** The translation key of each text (`allFiles` → `ALL_FILES`). */
function translationKey(name: string): string {
    return name.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase();
}

/**
 * One block of a language file (`NATIVE`, `APP_MENU`). A missing file, or a
 * key missing in it, falls back to English text by text: a dialog or a menu
 * always has its words.
 */
function readTranslationGroup<T extends object>(
    directory: string,
    language: string,
    group: string,
    english: T
): T {
    const strings = { ...english };
    try {
        const block = JSON.parse(
            readFileSync(join(directory, `${language}.json`), 'utf8')
        )[group];
        for (const name of Object.keys(strings) as (keyof T & string)[]) {
            const value = block?.[translationKey(name)];
            if (typeof value === 'string' && value.trim()) {
                strings[name] = value as T[keyof T & string];
            }
        }
    } catch {
        /* A dialog must still open if the language files are missing. */
    }
    return strings;
}

export function readNativeStrings(
    directory: string,
    language: string
): NativeStrings {
    return readTranslationGroup(
        directory,
        language,
        'NATIVE',
        ENGLISH_NATIVE_STRINGS
    );
}

/** The right-click words, from the application menu's own keys. */
export function readEditMenuStrings(
    directory: string,
    language: string
): EditMenuStrings {
    return readTranslationGroup(
        directory,
        language,
        'APP_MENU',
        ENGLISH_EDIT_MENU_STRINGS
    );
}

/** Aurora's translations, or none when there is no app path (a bare test). */
function auroraDirectory(): string | undefined {
    try {
        return appTranslationDirectory();
    } catch {
        return undefined;
    }
}

let aurora: NativeStrings | undefined;
let auroraEditMenu: EditMenuStrings | undefined;

/**
 * The texts Aurora shows, read once per run (fr.json is about 176 kB, and the
 * language never changes while the app runs).
 */
export function nativeStrings(): NativeStrings {
    if (!aurora) {
        const directory = auroraDirectory();
        aurora = directory
            ? readNativeStrings(directory, DEFAULT_APP_LANGUAGE)
            : { ...ENGLISH_NATIVE_STRINGS };
    }
    return aurora;
}

/** The right-click words Aurora shows, read once per run. */
export function editMenuStrings(): EditMenuStrings {
    if (!auroraEditMenu) {
        const directory = auroraDirectory();
        auroraEditMenu = directory
            ? readEditMenuStrings(directory, DEFAULT_APP_LANGUAGE)
            : { ...ENGLISH_EDIT_MENU_STRINGS };
    }
    return auroraEditMenu;
}

/** For tests: forget the texts read, so the next call reads them again. */
export function resetNativeStringsForTests(): void {
    aurora = undefined;
    auroraEditMenu = undefined;
}
