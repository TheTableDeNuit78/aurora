import type { BackupItemValue } from './backup-items';

/**
 * 3R-FIREBASE: the columns a read-back writes back, and the values Firebase
 * hands back made fit for SQLite — `backup-restore-items.ts` writes with them
 * (moved out of it as is, 3R-FIREBASE-VIDER-ACCUEIL-F5, to keep it under its
 * 400 lines).
 */
export const FAVORITE_COLUMNS: readonly string[] = [
    'type',
    'xtream_id',
    'title',
    'poster_url',
    'backdrop_url',
    'tmdb_id',
    'release_year',
    'original_title',
    'identity_conflict',
    'added_at',
    'position',
];

export const POSITION_COLUMNS: readonly string[] = [
    'content_type',
    'content_xtream_id',
    'series_xtream_id',
    'season_number',
    'episode_number',
    'position_seconds',
    'duration_seconds',
    'updated_at',
];

/** NOT NULL columns with a default: a missing field takes the default. */
const DEFAULTS: Readonly<Record<string, number>> = {
    identity_conflict: 0,
    position_seconds: 0,
};

/** What Firebase can hand back, made fit for SQLite (no Buffer here: the web compiles this lib). */
export type Bindable = string | number | null;

function bindable(value: unknown): Bindable {
    if (value === undefined || value === null) return null;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (typeof value === 'string' || typeof value === 'number') return value;
    return JSON.stringify(value);
}

export function normalized(
    value: BackupItemValue,
    columns: readonly string[]
): Record<string, Bindable> {
    const out: Record<string, Bindable> = {};
    for (const column of columns) {
        const given = bindable(value[column]);
        out[column] =
            given === null && column in DEFAULTS ? DEFAULTS[column] : given;
    }
    return out;
}

export function sameColumns(
    local: BackupItemValue,
    remote: Record<string, Bindable>,
    columns: readonly string[]
): boolean {
    for (const column of columns) {
        if ((local[column] ?? null) !== remote[column]) return false;
    }
    return true;
}

/** A column's name, quoted for SQLite. */
export const q = (column: string): string => `"${column}"`;
