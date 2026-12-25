import { formatTime } from '@iptvnator/playback/util';
import {
    formatRemainingLabel,
    getPortalPlaybackProgressPercent,
    isPortalPlaybackInProgress,
    isPortalPlaybackWatched,
    pcLibraryEpisodeCode,
    pcLibraryPosition,
    type PcLibraryTitle,
    pcLibraryUpNext,
} from '@iptvnator/portal/shared/util';
import type { PcLibraryTmdbEpisode } from '@iptvnator/services/pc-library';
import type {
    PcLibraryBridge,
    PcLibraryFile,
} from '@iptvnator/shared/interfaces';
import { episodeOwnName } from '@iptvnator/shared/m3u-utils';
import type { VodMoreMenuItem } from '@iptvnator/ui/components';

/** An i18n key and what it is filled with. */
export interface PcLibraryLabel {
    readonly key: string;
    readonly params?: Readonly<Record<string, number | string>>;
}

/** Where he is in a file. */
export interface PcLibraryProgress {
    readonly watched: boolean;
    readonly started: boolean;
    /** 0 unless started, and its length known. */
    readonly percent: number;
    /** « il reste 18 min », when its length is known. */
    readonly remaining: PcLibraryLabel | null;
}

/** An episode, as its row shows it. */
export interface PcLibraryEpisodeRow {
    readonly file: PcLibraryFile;
    readonly code: string;
    /** « 04 », in the place of a still when there is no image at all. */
    readonly stillNumber: string;
    /** '' when neither TMDB nor its file names it: « Épisode 4 ». */
    readonly name: string;
    readonly plot?: string;
    readonly stillUrl?: string;
    readonly progress: PcLibraryProgress;
    readonly state: PcLibraryLabel | null;
}

/** The sheet's main button; its file is what it plays. */
export interface PcLibraryPrimaryAction {
    readonly file: PcLibraryFile;
    readonly icon: string;
    readonly label: PcLibraryLabel;
    readonly meta: PcLibraryLabel | null;
}

/** What a row of « ⋯ » does with its file. */
export type PcLibraryFileAction = 'outside' | 'restart' | 'reveal' | 'watched';

/**
 * Its length in seconds, met while it played or read from the file; 0: not
 * known. A place of 1 s is that of a file marked as watched without one.
 */
export function pcLibraryLength({
    durationSeconds,
    place,
}: PcLibraryFile): number {
    const met = place?.durationSeconds ?? 0;
    return met > 1 ? met : (durationSeconds ?? 0);
}

export function pcLibraryProgress({ place }: PcLibraryFile): PcLibraryProgress {
    const position = pcLibraryPosition(place);
    const started = isPortalPlaybackInProgress(position);
    return {
        percent: started ? getPortalPlaybackProgressPercent(position) : 0,
        remaining: started ? formatRemainingLabel(place) : null,
        started,
        watched: isPortalPlaybackWatched(position),
    };
}

export function pcLibraryEpisodeRow(
    file: PcLibraryFile,
    seriesTitle: string,
    tmdb: PcLibraryTmdbEpisode | undefined
): PcLibraryEpisodeRow {
    const progress = pcLibraryProgress(file);
    return {
        code: pcLibraryEpisodeCode(file),
        file,
        name: episodeOwnName(
            tmdb?.title || file.title,
            seriesTitle,
            file.season,
            file.episode
        ),
        plot: tmdb?.plot,
        progress,
        state: episodeState(file, progress),
        stillNumber: String(file.episode ?? 0).padStart(2, '0'),
        stillUrl: tmdb?.stillUrl,
    };
}

/** `null`: nothing here plays it (a phone, before a file it cannot read). */
export function pcLibraryPrimaryAction(
    title: PcLibraryTitle,
    opensOutside: boolean
): PcLibraryPrimaryAction | null {
    const next = title.kind === 'series' ? pcLibraryUpNext(title) : null;
    const file = title.kind === 'series' ? next?.episode : title.file;
    if (!file || (!file.playsHere && !opensOutside)) return null;
    const code = next ? pcLibraryEpisodeCode(file) : '';
    if (!file.playsHere) {
        return {
            file,
            icon: 'open_in_new',
            label: { key: 'DOWNLOADS.OPEN_IN_SYSTEM' },
            meta: next
                ? {
                      key: 'PORTALS.DETAIL.PLAY_EPISODE_CODE',
                      params: { code },
                  }
                : null,
        };
    }
    const { remaining, started } = pcLibraryProgress(file);
    return {
        file,
        icon: 'play_arrow',
        label: next
            ? {
                  key: started
                      ? 'PORTALS.DETAIL.RESUME_EPISODE_CODE'
                      : 'PORTALS.DETAIL.PLAY_EPISODE_CODE',
                  params: { code },
              }
            : started
              ? resumeAt(file)
              : { key: 'DOWNLOADS.PLAY' },
        meta: remaining,
    };
}

/**
 * The rows of « ⋯ » for a file. What this page cannot do is absent: a phone
 * opens nothing in the PC's Windows.
 */
export function pcLibraryFileMenu(
    file: PcLibraryFile,
    can: (what: keyof PcLibraryBridge) => boolean
): readonly (VodMoreMenuItem & { readonly id: PcLibraryFileAction })[] {
    const { started, watched } = pcLibraryProgress(file);
    const row = (id: PcLibraryFileAction, icon: string, labelKey: string) => ({
        icon,
        id,
        labelKey,
        testId: `pc-library-${id}`,
    });
    return [
        ...(started && file.playsHere
            ? [row('restart', 'replay', 'PORTALS.DETAIL.PLAY_FROM_BEGINNING')]
            : []),
        // A film has its own « Vu » button, as on an account's sheet.
        ...(file.kind === 'episode' && can('pcLibrarySavePlace')
            ? [
                  row(
                      'watched',
                      watched ? 'check_circle' : 'check',
                      watched ? 'XTREAM.MARK_UNWATCHED' : 'XTREAM.MARK_WATCHED'
                  ),
              ]
            : []),
        // What our player does not read opens there by its own button.
        ...(file.playsHere && can('pcLibraryOpenOutside')
            ? [row('outside', 'open_in_new', 'DOWNLOADS.OPEN_IN_SYSTEM')]
            : []),
        ...(can('pcLibraryReveal')
            ? [row('reveal', 'folder_open', 'DOWNLOADS.REVEAL')]
            : []),
    ];
}

function resumeAt({ place }: PcLibraryFile): PcLibraryLabel {
    return {
        key: 'PORTALS.DETAIL.RESUME_AT',
        params: { time: formatTime(place?.positionSeconds) },
    };
}

function episodeState(
    file: PcLibraryFile,
    { remaining, started, watched }: PcLibraryProgress
): PcLibraryLabel | null {
    if (!file.playsHere) return { key: 'DOWNLOADS.PC_FILE_SHEET.WINDOWS_ONLY' };
    if (watched) return { key: 'DOWNLOADS.PC_FILE_SHEET.WATCHED' };
    return started ? (remaining ?? resumeAt(file)) : null;
}
