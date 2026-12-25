import { inject, Injectable } from '@angular/core';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { StreamResolverService } from '@iptvnator/portal/shared/data-access';
import { SettingsStore } from '@iptvnator/services';
import {
    epgProviderClockMs,
    type EpgProgram,
    isCatalogUnavailable,
    type PortalActivityItem,
} from '@iptvnator/shared/interfaces';
import { buildDashboardPortalLiveEpgEntry } from '@iptvnator/workspace/dashboard/data-access';
import {
    programmeStartMs,
    type TonightChannel,
    type TonightProgramme,
    type TonightWindow,
    tonightWindow,
} from './tonight-on-favorites.model';

/** The first favourite channels only: a guide each, read on every opening. */
export const TONIGHT_CHANNEL_LIMIT = 12;

/** Portal guides read at once: a provider is asked a few at a time. */
const PORTAL_GUIDES_AT_ONCE = 4;

/** The page opened again within five minutes reuses what was read. */
const KEPT_MS = 5 * 60_000;

/** The same favourite row, whatever list it is read from. */
export function tonightChannelId(item: PortalActivityItem): string {
    return `${item.source ?? 'm3u'}:${item.playlist_id}:${item.id}`;
}

/**
 * The guides of the favourite channels around tonight, for « Ce soir à la
 * télé, de tes favoris » on the Search page (Idée 3). Nothing is read that
 * the app does not read already: an M3U list's XMLTV through the guide's
 * own window lookup, one call for every channel (as the M3U guide does), and
 * an Xtream or Stalker channel through the resolver the favourites and
 * history pages use, its portal entry built as the Accueil's live cards
 * build it. A guide that fails leaves its channel with nothing tonight.
 */
@Injectable({ providedIn: 'root' })
export class TonightOnFavoritesService {
    private readonly epgBridge = inject(EpgRuntimeBridgeService);
    private readonly resolver = inject(StreamResolverService);
    private readonly settings = inject(SettingsStore);
    private kept: {
        readonly key: string;
        readonly at: number;
        readonly channels: Promise<TonightChannel[]>;
    } | null = null;

    /** The Réglages offset the guide is shown with (minutes). */
    offsetMinutes(): number {
        return this.settings.resolvedEpgOffsetMinutes();
    }

    load(
        favourites: readonly PortalActivityItem[],
        nowMs = Date.now()
    ): Promise<TonightChannel[]> {
        const channels = favourites
            .filter(
                (item) => item.type === 'live' && !isCatalogUnavailable(item)
            )
            .slice(0, TONIGHT_CHANNEL_LIMIT);
        if (channels.length === 0) {
            return Promise.resolve([]);
        }
        const offset = this.offsetMinutes();
        const window = tonightWindow(nowMs);
        const key = [
            channels.map(tonightChannelId).join('|'),
            offset,
            window.toMs,
        ].join('#');
        if (this.kept?.key === key && nowMs - this.kept.at < KEPT_MS) {
            return this.kept.channels;
        }
        const read = this.read(channels, window, offset);
        this.kept = { key, at: nowMs, channels: read };
        return read;
    }

    private async read(
        channels: readonly PortalActivityItem[],
        window: TonightWindow,
        offset: number
    ): Promise<TonightChannel[]> {
        const [m3u, portals] = await Promise.all([
            this.readM3u(channels, window, offset),
            this.readPortals(channels),
        ]);
        return channels.map((item, index) => ({
            id: tonightChannelId(item),
            name: item.title,
            logo: item.poster_url?.trim() || null,
            programmes:
                portals[index] ??
                m3u.get(item.epg_lookup_key?.trim() ?? '') ??
                [],
        }));
    }

    /** Every M3U favourite's XMLTV at once, over tonight at the provider clock. */
    private async readM3u(
        channels: readonly PortalActivityItem[],
        window: TonightWindow,
        offset: number
    ): Promise<Map<string, TonightProgramme[]>> {
        const keys = [
            ...new Set(
                channels
                    .filter((item) => !buildDashboardPortalLiveEpgEntry(item))
                    .map((item) => item.epg_lookup_key?.trim() ?? '')
                    .filter(Boolean)
            ),
        ];
        const found = new Map<string, TonightProgramme[]>();
        if (keys.length === 0) {
            return found;
        }
        const answer = await this.epgBridge
            .getProgramsForChannels({
                channelIds: keys,
                fromMs: epgProviderClockMs(window.fromMs, offset),
                toMs: epgProviderClockMs(window.toMs, offset),
            })
            .catch(() => null);
        for (const [key, programmes] of Object.entries(answer ?? {})) {
            found.set(key, toProgrammes(programmes));
        }
        return found;
    }

    /**
     * One guide per Xtream or Stalker favourite, a few at a time; `null` at
     * the index of a channel that is not a portal's.
     */
    private async readPortals(
        channels: readonly PortalActivityItem[]
    ): Promise<(TonightProgramme[] | null)[]> {
        const entries = channels.map(buildDashboardPortalLiveEpgEntry);
        const found: (TonightProgramme[] | null)[] = entries.map(() => null);
        let next = 0;
        const worker = async () => {
            while (next < entries.length) {
                const index = next++;
                const entry = entries[index];
                if (!entry) {
                    continue;
                }
                const rows = await this.resolver
                    .loadEpgItems(entry.item)
                    .catch(() => []);
                found[index] = toProgrammes(rows);
            }
        };
        await Promise.all(
            Array.from({ length: PORTAL_GUIDES_AT_ONCE }, () => worker())
        );
        return found;
    }
}

function toProgrammes(
    rows: readonly (
        EpgProgram | { title: string; start: string; start_timestamp?: string }
    )[]
): TonightProgramme[] {
    return rows.map((row) => ({
        title: row.title,
        startMs: programmeStartMs(row),
    }));
}
