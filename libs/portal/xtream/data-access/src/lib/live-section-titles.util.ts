import { inject } from '@angular/core';
import { SettingsStore } from '@iptvnator/services';
import {
    channelNameWithoutFrames,
    isFramedSectionName,
} from '@iptvnator/shared/interfaces';

/**
 * Idea 7, C104 B (Hugo, 22 Nov 2026 at 14:56: « tout les faux titres […]
 * apres il faut pas sup des chaines ou quoi ou des faux titres alors quils
 * donnent un live »). A provider files section titles among its channels,
 * « ##### SPORT ##### » at the head of its block: 495 rows on Hugo's account,
 * none with a guide channel nor an archive (22 Nov 2026,
 * `notes/fenetre-4-travail/cadres/mesure-cadres.cjs`); 16 of them, tried by
 * hand in the app that day, showed no picture. Direct hides such a row — a
 * framed name, nothing to play by —, keeps it in the database, and shows it
 * again when the settings ask (`showLiveSectionTitles`). A framed row with a
 * guide or an archive is a channel: it stays, its frames off its name.
 */
export interface LiveSectionRow {
    readonly title?: string | null;
    readonly name?: string | null;
    readonly epg_channel_id?: unknown;
    readonly tv_archive?: unknown;
}

/** Each row's answer, read once: the store keeps its row objects. */
const answers = new WeakMap<object, boolean>();

function hasGuide(row: LiveSectionRow): boolean {
    return String(row.epg_channel_id ?? '').trim() !== '';
}

function hasArchive(row: LiveSectionRow): boolean {
    return Number(row.tv_archive) > 0;
}

/** Whether the row is a section title, not a channel. */
export function isLiveSectionTitle(row: LiveSectionRow): boolean {
    let answer = answers.get(row);
    if (answer === undefined) {
        answer =
            !hasGuide(row) &&
            !hasArchive(row) &&
            isFramedSectionName(row.title ?? row.name);
        answers.set(row, answer);
    }
    return answer;
}

/**
 * Direct's rows without its section titles, unless `shown`. Nothing taken
 * out: the same array back.
 */
export function withoutLiveSectionTitles<T extends LiveSectionRow>(
    rows: readonly T[],
    shown: boolean
): readonly T[] {
    if (shown) return rows;
    let kept: T[] | null = null;
    for (let index = 0; index < rows.length; index++) {
        const row = rows[index];
        if (isLiveSectionTitle(row)) {
            kept ??= rows.slice(0, index);
            continue;
        }
        kept?.push(row);
    }
    return kept ?? rows;
}

/** {@link withoutLiveSectionTitles} for Direct's rows; other types pass. */
export function withoutLiveSectionTitlesOf<T extends LiveSectionRow>(
    type: string,
    rows: T[],
    shown: boolean
): T[] {
    return type === 'live'
        ? (withoutLiveSectionTitles(rows, shown) as T[])
        : rows;
}

/** Whether the settings show Direct's section titles (an injection context). */
export function injectLiveSectionTitlesShown(): () => boolean {
    const settings = inject(SettingsStore);
    return () => settings.showLiveSectionTitles?.() === true;
}

/**
 * {@link withoutLiveSectionTitlesOf}, the settings read at each call (an
 * injection context): what Direct's store asks.
 */
export function injectWithoutLiveSectionTitles(): <T extends LiveSectionRow>(
    type: string,
    rows: T[]
) => T[] {
    const shown = injectLiveSectionTitlesShown();
    return (type, rows) => withoutLiveSectionTitlesOf(type, rows, shown());
}

/**
 * A channel's name as Direct writes it: the provider's, without its frames
 * (idea 7, C104 A: « FR - TF1 FHD ◉ » reads « FR - TF1 FHD »).
 */
export function liveChannelShownName(row: LiveSectionRow): string {
    return channelNameWithoutFrames(row.title || row.name || '');
}
