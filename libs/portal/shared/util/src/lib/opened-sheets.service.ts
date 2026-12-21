import { Injectable, signal } from '@angular/core';
import { NEW_TITLE_DAYS } from '@iptvnator/shared/interfaces';

/**
 * Idée 22, C106 A (Hugo, 22 Nov 2026 at 15:48): « NOUVEAU » leaves a title as
 * soon as its sheet is opened — a film's or a series' —, for that account,
 * from one launch to the next; the two weeks after the provider added it
 * (`isNewTitle`) still bound it. The old Aurora kept the same record (its
 * D1186, `watched.ts:183-239`): per kind and per account, each opened id with
 * its hour, pruned past those two weeks so it never piles up. IPTVnator's
 * `recently_viewed` notes a playback, not an opened sheet: this is a record
 * of its own, kept on the device like the hidden titles
 * (`XtreamHiddenTitlesService`).
 */
export type OpenedSheetKind = 'movie' | 'series';

export const OPENED_SHEETS_STORAGE_PREFIX = 'aurora-opened-sheets';

/** One record per kind and per account: an id is only unique there. */
export function openedSheetsStorageKey(
    playlistId: string,
    kind: OpenedSheetKind
): string {
    return `${OPENED_SHEETS_STORAGE_PREFIX}:${kind}:${playlistId}`;
}

/** As long as a title stays new: an older opening can no longer matter. */
const KEEP_MS = NEW_TITLE_DAYS * 24 * 60 * 60 * 1000;
const NONE: ReadonlySet<string> = new Set();

type OpenedAt = Readonly<Record<string, number>>;

interface OpenedRecord {
    /** Each opened id, with the hour its sheet was first opened. */
    readonly at: OpenedAt;
    /** The same ids, one set per change: a reader compares it by identity. */
    readonly ids: ReadonlySet<string>;
}

function recent(at: Readonly<Record<string, unknown>>, now: number): OpenedAt {
    const kept: Record<string, number> = {};
    for (const [id, when] of Object.entries(at)) {
        if (
            typeof when === 'number' &&
            Number.isFinite(when) &&
            now - when < KEEP_MS
        ) {
            kept[id] = when;
        }
    }
    return kept;
}

function readOpened(key: string, now: number): OpenedAt {
    let saved: unknown = null;
    try {
        saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    } catch {
        // Unreadable: as nothing opened.
    }
    return saved && typeof saved === 'object' && !Array.isArray(saved)
        ? recent(saved as Record<string, unknown>, now)
        : {};
}

/**
 * The sheets opened these two weeks, per account and kind. The sheets write
 * it as they open; the cards read it next to `isNewTitle`, in a computed or a
 * template, and follow each new opening.
 */
@Injectable({ providedIn: 'root' })
export class OpenedSheetsService {
    /** Read by `openedIds`, moved by each new opening. */
    private readonly version = signal(0);
    private readonly records = new Map<string, OpenedRecord>();

    /** The sheet of `id` was just opened: its « NOUVEAU » leaves, on this account. */
    markOpened(
        playlistId: string | null | undefined,
        kind: OpenedSheetKind,
        id: number | string | null | undefined,
        now = Date.now()
    ): void {
        const opened = id == null ? '' : String(id).trim();
        if (!playlistId || !opened) return;
        const key = openedSheetsStorageKey(playlistId, kind);
        const record = this.record(key, now);
        const since = record.at[opened];
        if (since !== undefined && now - since < KEEP_MS) return;
        const at = { ...recent(record.at, now), [opened]: now };
        this.records.set(key, { at, ids: new Set(Object.keys(at)) });
        try {
            localStorage.setItem(key, JSON.stringify(at));
        } catch {
            // A device that refuses keeps the opening for this session only.
        }
        this.version.update((version) => version + 1);
    }

    /** The ids of this account and kind whose sheet was opened these two weeks. */
    openedIds(
        playlistId: string | null | undefined,
        kind: OpenedSheetKind
    ): ReadonlySet<string> {
        this.version();
        if (!playlistId) return NONE;
        return this.record(openedSheetsStorageKey(playlistId, kind), Date.now())
            .ids;
    }

    private record(key: string, now: number): OpenedRecord {
        const known = this.records.get(key);
        if (known) return known;
        const at = readOpened(key, now);
        const record = { at, ids: new Set(Object.keys(at)) };
        this.records.set(key, record);
        return record;
    }
}
