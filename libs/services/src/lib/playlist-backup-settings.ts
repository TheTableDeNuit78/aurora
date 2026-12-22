import {
    FirebaseBackupFileConnection,
    FirebaseBackupFileRestore,
    PlaylistBackupSettings,
    Settings,
} from '@iptvnator/shared/interfaces';
import {
    DEFAULT_SETTINGS,
    retireRemovedPlayer,
} from './settings-store.defaults';

/**
 * 3R-SAUVEGARDE-FICHIER-TOUT (Hugo, 7 Dec 2026 at 00:32: « Pour le fichier
 * sauvegarde, je veux tout ce qui est Firebase, clé, etc. »): the backup file
 * keeps every setting, the TMDB key included, and gives each one back — not
 * only the EPG addresses. The Firebase connection, kept by Electron, is not
 * a setting of this store (`PlaylistBackupManifestV1.firebase`, below).
 */

type Values = Record<string, unknown>;
type PlayerPaths = { mpv?: string; vlc?: string };

const isRecord = (value: unknown): value is Values =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * This PC's own paths, the `LOCAL_ONLY_SETTINGS` of the settings store, which
 * a Firebase restore never sets. A backup file sets them only when Electron
 * finds them here: the players, and the download folder
 * (3R-SAUVEGARDE-DOSSIER-TELECHARGEMENT, Hugo, 7 Dec 2026 at 03:14) — that
 * setting only: downloads still go to the folder authorized in Electron.
 */
const PLAYER_PATHS = [
    ['mpvPlayerPath', 'mpv'],
    ['vlcPlayerPath', 'vlc'],
] as const;
const FOLDER_PATHS = ['downloadFolder'] as const;

/** The file's settings: the EPG addresses apart, every other one in `values`. */
export function backupSettingsPayload(
    settings: Partial<Settings>,
    epgUrls: string[]
): PlaylistBackupSettings | undefined {
    const values: Values = JSON.parse(JSON.stringify(settings));
    delete values['epgUrl'];
    const hasValues = Object.keys(values).length > 0;
    if (epgUrls.length === 0 && !hasValues) return undefined;
    return {
        epgUrls,
        ...(hasValues ? { values: values as Partial<Settings> } : {}),
    };
}

/**
 * The settings of a file's `values` this PC takes, for one single write:
 * each setting the store saves (the keys of `DEFAULT_SETTINGS`, so a new one
 * comes too) whose value has its default's type. An unknown setting, a value
 * of another type, an empty TMDB key or a path this PC lacks: this PC's value
 * stays. The EPG addresses are left to `epgUrls`, merged.
 */
export async function restorableSettings(
    values: unknown,
    current: Partial<Settings>
): Promise<Partial<Settings>> {
    if (!isRecord(values)) return {};
    const defaults: Values = DEFAULT_SETTINGS;
    const here = current as Values;
    const patch: Values = {};
    for (const key of Object.keys(defaults)) {
        if (key === 'epgUrl' || !(key in values)) continue;
        const value = restorable(values[key], defaults[key], here[key]);
        if (value !== undefined) patch[key] = value;
    }
    // C316 b, C318 c, 3R-LECTEURS-HTML5-SEUL-F5, as a Firebase restore: a
    // removed player (MPV, VLC too) plays in HTML5, the double-click off.
    retireRemovedPlayer(patch);
    keepTmdbKeyUnlessGiven(patch, values);
    await keepPathsThisPcLacks(patch, here);
    return patch as Partial<Settings>;
}

/**
 * 3R-SAUVEGARDE-FICHIER-FIREBASE (C384 b; Hugo, 7 Dec 2026 at 16:44: « Pas
 * de mot de passe sur le fichier. Je m'en fous. Juste qu'il exporte aussi le
 * mot de passe »): this PC's Firebase connection for the file, from
 * Electron. None in the web app, on a PC not connected, or on a failure: the
 * file is written without it.
 */
export async function firebaseConnectionForBackup(): Promise<
    FirebaseBackupFileConnection | undefined
> {
    try {
        const connection =
            await window.electron?.firebaseBackupExportConnection?.();
        return connection ?? undefined;
    } catch {
        return undefined;
    }
}

/**
 * The file's connection given to Electron, which takes it only on a PC not
 * connected yet and checks it whole; none in the file, nothing asked. Never
 * throws: the restore of the rest stands.
 */
export async function restoreFirebaseConnection(
    value: unknown
): Promise<FirebaseBackupFileRestore | undefined> {
    if (!isRecord(value)) return undefined;
    try {
        return await window.electron?.firebaseBackupImportConnection?.(value);
    } catch {
        return 'failed';
    }
}

/** Electron's own copy follows a restore, as after a save in Settings. */
export async function mirrorRestoredSettings(
    restored: Partial<Settings>,
    store: { getSettings(): Partial<Settings> }
): Promise<void> {
    if (Object.keys(restored).length === 0) return;
    try {
        await window.electron?.updateSettings?.(store.getSettings());
    } catch {
        // The restore stands; the next save in Settings sends them again.
    }
}

/** `value` when it has the type of `model`, the setting's default. */
function restorable(value: unknown, model: unknown, here: unknown): unknown {
    if (Array.isArray(model)) {
        return isListOf(value, model) ? joinLists(value, here) : undefined;
    }
    if (isRecord(model)) {
        return isRecord(value) ? mergeGroup(value, model, here) : undefined;
    }
    const sameType =
        typeof value === typeof model &&
        (typeof value !== 'number' || Number.isFinite(value));
    return sameType ? value : undefined;
}

/** Items of the default's type; text when it is empty, as each list setting. */
function isListOf(value: unknown, model: unknown[]): value is unknown[] {
    const itemType = model.length > 0 ? typeof model[0] : 'string';
    return (
        Array.isArray(value) && value.every((item) => typeof item === itemType)
    );
}

/** The file's list, then this PC's items it lacks: like `epgUrl`, never replaced. */
function joinLists(value: unknown[], here: unknown): unknown[] {
    const joined: unknown[] = [];
    for (const item of [...value, ...(Array.isArray(here) ? here : [])]) {
        if (!joined.includes(item)) joined.push(item);
    }
    return joined;
}

/**
 * A group (rails, TMDB, keys): the file's entries of the right type over this
 * PC's. A group with fixed entries takes only those it knows; an open one,
 * empty by default (`playerKeyBindings`), takes text entries.
 */
function mergeGroup(value: Values, model: Values, here: unknown): Values {
    const known = Object.keys(model);
    const merged: Values = isRecord(here) ? { ...here } : {};
    for (const key of known.length > 0 ? known : Object.keys(value)) {
        if (!(key in value)) continue;
        const type = known.length > 0 ? model[key] : '';
        const entry = restorable(value[key], type, merged[key]);
        if (entry !== undefined) merged[key] = entry;
    }
    return merged;
}

/** An empty TMDB key in the file: none given, so the store keeps this PC's. */
function keepTmdbKeyUnlessGiven(patch: Values, values: Values): void {
    const tmdb = patch['tmdb'];
    const file = values['tmdb'];
    const key = isRecord(file) ? file['apiKey'] : undefined;
    if (isRecord(tmdb) && !(typeof key === 'string' && key.trim() !== '')) {
        delete tmdb['apiKey'];
    }
}

async function keepPathsThisPcLacks(
    patch: Values,
    here: Values
): Promise<void> {
    const asked: PlayerPaths = {};
    for (const [name, player] of PLAYER_PATHS) {
        const path = patch[name];
        if (
            typeof path === 'string' &&
            path.trim() !== '' &&
            path !== here[name]
        ) {
            asked[player] = path;
        } else {
            delete patch[name];
        }
    }
    const noPlayerToAsk = Object.keys(asked).length === 0;
    // The folder and the players are asked at the same time: the restore
    // waits for the slower answer, not for one after the other.
    const [foldersHere, found] = await Promise.all([
        Promise.all(
            FOLDER_PATHS.map((name) => folderHere(patch[name], here[name]))
        ),
        noPlayerToAsk ? Promise.resolve(undefined) : playersFound(asked),
    ]);
    FOLDER_PATHS.forEach((name, index) => {
        if (!foldersHere[index]) delete patch[name];
    });
    if (noPlayerToAsk) return;
    for (const [name, player] of PLAYER_PATHS) {
        // `false` is a proven absence, `null` an unknown: only `true` counts.
        if (found?.[player] !== true) delete patch[name];
    }
}

/** Only a text naming another folder than this PC's, that Electron finds. */
async function folderHere(path: unknown, thisPc: unknown): Promise<boolean> {
    return (
        typeof path === 'string' &&
        path.trim() !== '' &&
        path !== thisPc &&
        (await folderFound(path)) === true
    );
}

async function playersFound(paths: PlayerPaths) {
    try {
        return await window.electron?.getExternalPlayerAvailability?.(paths);
    } catch {
        return undefined;
    }
}

/** No bridge (web, an older Electron) or a failure: unknown, so this PC's stays. */
async function folderFound(folder: string) {
    try {
        return await window.electron?.downloadsFolderExists?.(folder);
    } catch {
        return undefined;
    }
}
