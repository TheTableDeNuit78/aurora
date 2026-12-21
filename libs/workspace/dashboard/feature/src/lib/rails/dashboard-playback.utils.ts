import {
    resolvePortalActivityWatchKind,
    type PlaybackPositionData,
    type PortalActivityItem,
} from '@iptvnator/shared/interfaces';
import type { GlobalRecentItem } from '@iptvnator/workspace/dashboard/data-access';

import {
    formatRemainingLabel,
    playbackProgressPercent,
    type RemainingTimeLabel,
} from '@iptvnator/portal/shared/util';

export type DashboardRemainingLabel = RemainingTimeLabel;
export { formatRemainingLabel, playbackProgressPercent };

/**
 * « il reste … » on the home page: only past 30 seconds, as the old one
 * wrote it (HomePage.tsx:587-590) — a title all but finished says nothing.
 * The details pages and the episodes keep the shared rule.
 */
export function dashboardRemainingLabel(
    position: Parameters<typeof formatRemainingLabel>[0]
): DashboardRemainingLabel | null {
    if (
        position?.durationSeconds != null &&
        position.durationSeconds - position.positionSeconds <= 30
    ) {
        return null;
    }
    return formatRemainingLabel(position);
}

export function buildPlaybackPositionReloadKey(
    items: readonly Pick<
        GlobalRecentItem,
        'playlist_id' | 'type' | 'xtream_id'
    >[]
): string {
    return items
        .filter((item) => item.type === 'movie' || item.type === 'series')
        .map((item) => `${item.playlist_id}::${item.type}::${item.xtream_id}`)
        .sort()
        .join('|');
}

export function isContinueWatchingRecentItem(
    item: Pick<GlobalRecentItem, 'type'>
): boolean {
    return item.type === 'movie' || item.type === 'series';
}

/**
 * "S1·E5" for an item whose progress is tracked per episode. Keyed on the
 * WATCH kind: a Stalker embedded-VOD / lazy `is_series` show routes as a
 * movie but still names the episode it is on.
 */
export function buildDashboardEpisodeBadge(
    item: Pick<PortalActivityItem, 'type' | 'watch_kind'>,
    position: PlaybackPositionData | null,
    translate: (key: string, params: Record<string, number>) => string
): string | null {
    return resolvePortalActivityWatchKind(item) === 'series' &&
        position?.seasonNumber != null &&
        position?.episodeNumber != null
        ? translate('WORKSPACE.DASHBOARD.SEASON_EPISODE_BADGE', {
              season: position.seasonNumber,
              episode: position.episodeNumber,
          })
        : null;
}
