/**
 * The settings of Hugo's Firebase backup the phone takes (the mobile app, 4.2
 * and 4.9: his TMDB key comes with them; Hugo, 23 Dec 2026 at 03:22: « Tout
 * doit se gérer directement dans l'application. Donc Firebase, les clés TMDB,
 * etc. »). Handed as the backup file's own settings: its import checks each
 * value (`playlist-backup-settings.ts`).
 *
 * A setting changed on the phone is the phone's: only one still at its
 * default takes the PC's, and only when a PC changed it since the last
 * reading — one put back to its default here stays so. The settings all the
 * devices share follow the PC (`SHARED_APP_SETTINGS`); a phone without a
 * TMDB key always takes the backup's.
 */
import { DEFAULT_SETTINGS } from '@iptvnator/services';
import { textHash } from '@iptvnator/services/playlist-backup';
import type { PhoneBackupSetting } from '@iptvnator/shared/firebase-backup/phone';
import {
    SHARED_APP_SETTINGS,
    type PlaylistBackupSettings,
    type Settings,
} from '@iptvnator/shared/interfaces';
import type { SeenPlaces } from './phone-backup-union';

const APP_SCOPE = 'app.';
const LISTS_SCOPE = 'lists.';

const settingSeenKey = (name: string): string => `setting/${name}`;
/** An address may hold a login: hashed. */
const epgSeenKey = (url: string): string => `epg/${textHash(url)}`;

export interface PhoneSettings {
    /** For the import; `null`: nothing to change here. */
    readonly settings: PlaylistBackupSettings | null;
    /** The window's lists (`lists.*`), by name: `takeBackupLists` reads them. */
    readonly lists: Readonly<Record<string, unknown>>;
    /** To keep once the import succeeded, never before. */
    readonly seen: SeenPlaces;
}

export function phoneSettings(
    theirs: readonly PhoneBackupSetting[],
    here: Partial<Settings>,
    before: SeenPlaces
): PhoneSettings {
    const values: Record<string, unknown> = {};
    const lists: Record<string, unknown> = {};
    const seen: Record<string, number> = {};
    let epgUrls: string[] = [];
    for (const { name, at, json } of theirs) {
        const value = parsed(json);
        if (value === undefined) continue;
        if (name.startsWith(LISTS_SCOPE)) {
            lists[name.slice(LISTS_SCOPE.length)] = value;
            continue;
        }
        if (!name.startsWith(APP_SCOPE)) continue;
        const own = name.slice(APP_SCOPE.length);
        seen[settingSeenKey(own)] = at;
        if (own === 'epgUrl') {
            const urls = textsOf(value);
            for (const url of urls) seen[epgSeenKey(url)] = at;
            // One taken off here since stays off: the import only ever adds.
            epgUrls = urls.filter((url) => !(epgSeenKey(url) in before));
        } else if (takes(own, value, here, before[settingSeenKey(own)] !== at))
            values[own] = value;
    }
    const some = Object.keys(values).length > 0;
    return {
        settings:
            some || epgUrls.length > 0
                ? {
                      epgUrls,
                      ...(some ? { values: values as Partial<Settings> } : {}),
                  }
                : null,
        lists,
        seen,
    };
}

function takes(
    name: string,
    value: unknown,
    here: Partial<Settings>,
    changedThere: boolean
): boolean {
    const defaults: Record<string, unknown> = DEFAULT_SETTINGS;
    // The PC's own folder is not the phone's (`LOCAL_ONLY_SETTINGS`).
    if (name === 'downloadFolder' || !(name in defaults)) return false;
    const mine = (here as Record<string, unknown>)[name];
    if (same(value, mine)) return false;
    if (name === 'tmdb' && !hasTmdbKey(mine) && hasTmdbKey(value)) return true;
    if (!changedThere) return false;
    return (
        SHARED_APP_SETTINGS.includes(name) ||
        mine === undefined ||
        same(mine, defaults[name])
    );
}

function hasTmdbKey(tmdb: unknown): boolean {
    const key = (tmdb as { apiKey?: unknown } | null | undefined)?.apiKey;
    return typeof key === 'string' && key.trim() !== '';
}

/** The same value, whatever the order of its fields. */
function same(a: unknown, b: unknown): boolean {
    return sorted(a) === sorted(b);
}

const sorted = (value: unknown): string | undefined =>
    JSON.stringify(value, (_, part: unknown) =>
        typeof part === 'object' && part !== null && !Array.isArray(part)
            ? Object.keys(part)
                  .sort()
                  .reduce<Record<string, unknown>>((all, key) => {
                      all[key] = (part as Record<string, unknown>)[key];
                      return all;
                  }, {})
            : part
    );

function parsed(json: string): unknown {
    try {
        return JSON.parse(json) as unknown;
    } catch {
        return undefined;
    }
}

const textsOf = (value: unknown): string[] =>
    (Array.isArray(value) ? value : [value]).filter(
        (item): item is string => typeof item === 'string' && item !== ''
    );
