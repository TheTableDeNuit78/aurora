import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_APP_LANGUAGE } from '@iptvnator/shared/interfaces';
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
    selectRecordingFolder: string;
    selectSubtitleFile: string;
    subtitleFiles: string;
    playlistFiles: string;
    allFiles: string;
    localEpgTitle: string;
    localEpgMessage: string;
    /** `{{path}}` is replaced by the file's path. */
    localEpgDetail: string;
    allow: string;
    cancel: string;
}

/** The texts IPTVnator wrote in the code: the fallback of a missing key. */
export const ENGLISH_NATIVE_STRINGS: NativeStrings = {
    selectDownloadFolder: 'Select Download Folder',
    selectRecordingFolder: 'Select Recording Folder',
    selectSubtitleFile: 'Select Subtitle File',
    subtitleFiles: 'Subtitle files',
    playlistFiles: 'Playlists',
    allFiles: 'All Files',
    localEpgTitle: 'Allow local EPG file?',
    localEpgMessage: 'Read this file as an EPG source?',
    localEpgDetail:
        '{{path}}\n\nAurora will read the XMLTV guide data in this file. Only allow files you added yourself.',
    allow: 'Allow',
    cancel: 'Cancel',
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
