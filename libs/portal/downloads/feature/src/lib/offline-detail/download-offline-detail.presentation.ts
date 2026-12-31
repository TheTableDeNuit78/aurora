import {
    durationChipLabel,
    ratingChipLabel,
} from '@iptvnator/portal/shared/util';
import { downloadsOnPhone, type DownloadItem } from '@iptvnator/services';
import {
    playsInApp,
    type DownloadMetadataPerson,
    type DownloadMetadataSnapshot,
    type TmdbEnrichedCastMember,
} from '@iptvnator/shared/interfaces';
import { episodeOwnName } from '@iptvnator/shared/m3u-utils';
import type { VodMoreMenuSection } from '@iptvnator/ui/components';
import type {
    DeepReadonly,
    DownloadOfflineDetail,
    DownloadOfflineEpisode,
    DownloadOfflineSeason,
} from './download-offline-detail.viewmodel';

export type OfflineDetailItem = DeepReadonly<DownloadItem>;

export function parseOfflineDownloadId(
    value: string | null
): number | undefined {
    const normalized = value?.trim() ?? '';
    if (!/^\d+$/.test(normalized)) return undefined;
    const parsed = Number(normalized);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export function offlineDetailRepresentative(
    detail: DownloadOfflineDetail | undefined
): OfflineDetailItem | undefined {
    if (!detail) return undefined;
    return detail.kind === 'series' ? detail.representative : detail.item;
}

/** The film's « ⋯ », as on its sheet; on the phone it would hold nothing. */
export function offlineMovieMenu(
    item: OfflineDetailItem,
    pending: boolean
): readonly VodMoreMenuSection[] {
    if (downloadsOnPhone()) return [];
    const reveal = {
        id: 'reveal',
        labelKey: 'DOWNLOADS.REVEAL',
        icon: 'folder_open',
        testId: 'movie-reveal',
        disabled: pending,
    };
    if (!playsInApp(item.filePath)) return [{ items: [reveal] }];
    const playOutside = {
        id: 'play-outside',
        labelKey: 'DOWNLOADS.OPEN_IN_SYSTEM',
        icon: 'open_in_new',
        testId: 'movie-play-outside',
        disabled: pending,
    };
    return [{ items: [playOutside, reveal] }];
}

export function offlineMetadataResolutionKey(
    detail: DownloadOfflineDetail | undefined,
    downloadId: number | undefined,
    language: string
): string | undefined {
    const item = offlineDetailRepresentative(detail);
    if (!detail || !item || downloadId === undefined) return undefined;
    const snapshot = detail.snapshot as DownloadMetadataSnapshot | undefined;
    return JSON.stringify([
        detail.kind,
        downloadId,
        item.id,
        item.playlistId,
        item.xtreamId,
        item.seriesXtreamId,
        item.seasonNumber,
        item.episodeNumber,
        item.title,
        item.posterUrl,
        language.trim() || 'en',
        snapshot,
    ]);
}

export function offlineSeasonKey(season: DownloadOfflineSeason): string {
    return season.seasonNumberState === 'known'
        ? `season-${season.seasonNumber}`
        : 'season-unknown';
}

export function offlineSeasonTestId(season: DownloadOfflineSeason): string {
    return `offline-${offlineSeasonKey(season)}`;
}

export function offlineEpisodeCount(
    season: DownloadOfflineSeason | undefined
): number {
    return season?.episodes.length ?? 0;
}

export function offlineEpisodeCoordinate(
    seasonNumber: number | null,
    episodeNumber: number | null
): string {
    const coordinate = (prefix: string, value: number | null) =>
        `${prefix}${value === null ? '??' : String(value).padStart(2, '0')}`;
    return `${coordinate('S', seasonNumber)}${coordinate('E', episodeNumber)}`;
}

/**
 * The episode's own name beside « S01E02 », by the series sheet's rule:
 * without the series' name nor the code; '' when nothing else is left.
 */
export function offlineEpisodeName(
    episode: DownloadOfflineEpisode,
    seriesTitle: string
): string {
    return episodeOwnName(
        episode.episodeMetadata?.title?.trim() || episode.item.title,
        seriesTitle,
        episode.seasonNumber,
        episode.episodeNumber
    );
}

/** « 04 », in the place of a still when there is no image at all. */
export function offlineStillNumber(episode: DownloadOfflineEpisode): string {
    return episode.episodeNumber === null
        ? '??'
        : String(episode.episodeNumber).padStart(2, '0');
}

export function offlineEpisodePlot(
    episode: DownloadOfflineEpisode
): string | undefined {
    return episode.episodeMetadata?.plot?.trim() || undefined;
}

export function offlineFileByteCount(
    item: OfflineDetailItem
): number | undefined {
    return [item.totalBytes, item.bytesDownloaded].find(
        (value): value is number =>
            value !== undefined && Number.isFinite(value) && value > 0
    );
}

/** The duration as the title's own sheet writes it: « 1 h 59 ». */
export function offlineDurationLabel(minutes: number | undefined) {
    return durationChipLabel((minutes ?? 0) * 60);
}

/** Its rating, to one decimal as well: « 5.5 », never « 5.538 ». */
export function offlineRatingLabel(rating: number | undefined): string | null {
    return rating !== undefined && offlinePositiveFinite(rating)
        ? ratingChipLabel(rating)
        : null;
}

export function offlinePositiveFinite(value: number): boolean {
    return Number.isFinite(value) && value > 0;
}

export function boundedOfflinePeople(
    values: readonly DownloadMetadataPerson[] | undefined
): readonly DownloadMetadataPerson[] {
    const people: DownloadMetadataPerson[] = [];
    const seenProviderIds = new Set<number>();
    const seenNames = new Set<string>();
    for (const person of values ?? []) {
        if (!person.name.trim()) continue;
        const nameKey = offlinePersonNameKey(person);
        const duplicate =
            seenNames.has(nameKey) ||
            (person.tmdbPersonId !== undefined &&
                seenProviderIds.has(person.tmdbPersonId));
        seenNames.add(nameKey);
        if (person.tmdbPersonId !== undefined) {
            seenProviderIds.add(person.tmdbPersonId);
        }
        if (duplicate) continue;
        people.push(person);
        if (people.length === 12) break;
    }
    return people;
}

/** The shared cast row's shape: the role becomes the character line. */
export function offlinePeopleAsCast(
    people: readonly DownloadMetadataPerson[]
): TmdbEnrichedCastMember[] {
    return people.map((person) => ({
        name: person.name,
        character: person.role,
        profileUrl: person.profileUrl ?? null,
        tmdbPersonId: person.tmdbPersonId,
    }));
}

function offlinePersonNameKey(person: DownloadMetadataPerson): string {
    return [
        person.name.trim().toLowerCase(),
        person.role?.trim().toLowerCase() ?? '',
    ].join(':');
}

/**
 * Whether a page of the app opened this sheet: the Downloads page, or since
 * idea 130 « Lire » on Home and on a film's sheet without internet. « Back »
 * goes back there.
 */
export function cameFromTheApp(state: unknown): boolean {
    if (!state || typeof state !== 'object') return false;
    const { navigationId, returnUrl } = state as Record<string, unknown>;
    return (
        typeof returnUrl === 'string' &&
        returnUrl.startsWith('/workspace/') &&
        typeof navigationId === 'number' &&
        navigationId > 1
    );
}

export function safeOfflineManagerReturnUrl(
    state: unknown,
    currentUrl: string
): string | undefined {
    if (!state || typeof state !== 'object') return undefined;
    const record = state as Record<string, unknown>;
    const returnUrl = record['returnUrl'];
    const navigationId = record['navigationId'];
    if (
        typeof returnUrl !== 'string' ||
        typeof navigationId !== 'number' ||
        navigationId <= 1 ||
        !returnUrl.startsWith('/') ||
        returnUrl.startsWith('//')
    ) {
        return undefined;
    }
    const currentPath = currentUrl.split(/[?#]/, 1)[0].replace(/\/$/, '');
    const managerPath = currentPath.replace(/\/[^/]+$/, '');
    const returnPath = returnUrl.split(/[?#]/, 1)[0].replace(/\/$/, '');
    const managerPattern =
        /^\/workspace\/(?:downloads|(?:xtreams|stalker)\/[^/?#]+\/downloads)$/;
    return managerPattern.test(managerPath) && returnPath === managerPath
        ? returnUrl
        : undefined;
}
