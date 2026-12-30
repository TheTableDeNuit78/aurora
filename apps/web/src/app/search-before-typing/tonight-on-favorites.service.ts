import { inject, Injectable } from '@angular/core';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { StreamResolverService } from '@iptvnator/portal/shared/data-access';
import { SettingsStore } from '@iptvnator/services';
import {
    epgDisplayTimeMs,
    epgProviderClockMs,
    type EpgProgram,
    isCatalogUnavailable,
    phoneApp,
    type PortalActivityItem,
} from '@iptvnator/shared/interfaces';
import { buildDashboardPortalLiveEpgEntry } from '@iptvnator/workspace/dashboard/data-access';
import {
    EVENING_START_HOUR,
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

/** The phone app's evening, from one opening of the app to the next (4.60). */
export const TONIGHT_KEPT_KEY = 'aurora-tonight-guides';

/** The evening's programmes, as the phone app writes them down. */
interface KeptEvening {
    readonly evening: string;
    readonly programmes: Record<string, TonightProgramme[]>;
}

/** What was read of one evening, at one offset. */
interface ReadEvening {
    readonly evening: string;
    /** The last guide read of each channel. */
    readonly programmes: Map<string, TonightProgramme[]>;
    /** The phone app's channels whose guide is not asked for again. */
    readonly whole: Set<string>;
}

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
 *
 * The phone app, whose data are counted, asks a provider once an evening for
 * each channel (4.60): an answer that goes past midnight holds the evening
 * whole, and is written down for the next opening of the app.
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
    private readonly isPhoneApp = phoneApp() !== null;
    private lastRead: ReadEvening = {
        evening: '',
        programmes: new Map(),
        whole: new Set(),
    };

    /** The Réglages offset the guide is shown with (minutes). */
    offsetMinutes(): number {
        return this.settings.resolvedEpgOffsetMinutes();
    }

    /**
     * What was last read of this evening on these channels, at once: the page
     * opened again shows it while `load` asks their guides again
     * (5-RECHERCHE-CE-SOIR-REVENUE-VIDE-F3).
     */
    known(
        favourites: readonly PortalActivityItem[],
        nowMs = Date.now()
    ): TonightChannel[] {
        const { programmes } = this.readOf(
            tonightWindow(nowMs),
            this.offsetMinutes()
        );
        return tonightChannels(favourites)
            .filter((item) => programmes.has(tonightChannelId(item)))
            .map((item) => tonightChannel(item, programmes));
    }

    load(
        favourites: readonly PortalActivityItem[],
        nowMs = Date.now()
    ): Promise<TonightChannel[]> {
        const channels = tonightChannels(favourites);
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

    /** The programmes read so far, forgotten with the evening they are of. */
    private readOf(window: TonightWindow, offset: number): ReadEvening {
        const evening = `${window.toMs}#${offset}`;
        if (this.lastRead.evening !== evening) {
            const programmes = this.isPhoneApp
                ? keptProgrammes(evening)
                : new Map<string, TonightProgramme[]>();
            this.lastRead = {
                evening,
                programmes,
                whole: new Set(programmes.keys()),
            };
        }
        return this.lastRead;
    }

    private async read(
        channels: readonly PortalActivityItem[],
        window: TonightWindow,
        offset: number
    ): Promise<TonightChannel[]> {
        const evening = this.readOf(window, offset);
        const { programmes, whole } = evening;
        const asked = channels.filter(
            (item) => !whole.has(tonightChannelId(item))
        );
        const [m3u, portals] = await Promise.all([
            this.readM3u(asked, window, offset),
            this.readPortals(asked),
        ]);
        const known = whole.size;
        asked.forEach((item, index) => {
            const id = tonightChannelId(item);
            const isPortal = !!buildDashboardPortalLiveEpgEntry(item);
            const answer = isPortal
                ? portals[index]
                : m3u && (m3u.get(item.epg_lookup_key?.trim() ?? '') ?? []);
            // A guide that fails keeps what it last said of this evening.
            if (!answer) {
                return;
            }
            programmes.set(id, answer);
            // A short guide can stop in the middle of the evening: only one
            // that goes past midnight has all of it.
            if (
                this.isPhoneApp &&
                isPortal &&
                answer.some(
                    ({ startMs }) =>
                        epgDisplayTimeMs(startMs, offset) >= window.toMs
                )
            ) {
                whole.add(id);
            }
        });
        if (whole.size > known && evening === this.lastRead) {
            keepEvening(evening, window, offset);
        }
        return channels.map((item) => tonightChannel(item, programmes));
    }

    /**
     * Every M3U favourite's XMLTV at once, over tonight at the provider clock;
     * `null` when the guide does not answer.
     */
    private async readM3u(
        channels: readonly PortalActivityItem[],
        window: TonightWindow,
        offset: number
    ): Promise<Map<string, TonightProgramme[]> | null> {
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
        if (!answer) {
            return null;
        }
        for (const [key, programmes] of Object.entries(answer)) {
            found.set(key, toProgrammes(programmes));
        }
        return found;
    }

    /**
     * One guide per Xtream or Stalker favourite, a few at a time; `null` at
     * the index of a channel that is not a portal's, or whose portal fails.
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
                    .catch(() => null);
                found[index] = rows && toProgrammes(rows);
            }
        };
        await Promise.all(
            Array.from({ length: PORTAL_GUIDES_AT_ONCE }, () => worker())
        );
        return found;
    }
}

/** The first favourite channels: those whose guides are read. */
function tonightChannels(
    favourites: readonly PortalActivityItem[]
): PortalActivityItem[] {
    return favourites
        .filter((item) => item.type === 'live' && !isCatalogUnavailable(item))
        .slice(0, TONIGHT_CHANNEL_LIMIT);
}

function tonightChannel(
    item: PortalActivityItem,
    programmes: ReadonlyMap<string, TonightProgramme[]>
): TonightChannel {
    const id = tonightChannelId(item);
    return {
        id,
        name: item.title,
        logo: item.poster_url?.trim() || null,
        programmes: programmes.get(id) ?? [],
    };
}

/** What the phone app wrote down of this evening, at this offset. */
function keptProgrammes(evening: string): Map<string, TonightProgramme[]> {
    try {
        const kept: KeptEvening | null = JSON.parse(
            localStorage.getItem(TONIGHT_KEPT_KEY) ?? 'null'
        );
        return new Map(
            kept?.evening === evening ? Object.entries(kept.programmes) : []
        );
    } catch {
        return new Map();
    }
}

/** Writes down the evening's own programmes of the channels known whole. */
function keepEvening(
    { evening, programmes, whole }: ReadEvening,
    window: TonightWindow,
    offset: number
): void {
    const fromMs = new Date(window.toMs - 1).setHours(
        EVENING_START_HOUR,
        0,
        0,
        0
    );
    const kept: KeptEvening = { evening, programmes: {} };
    for (const id of whole) {
        kept.programmes[id] = (programmes.get(id) ?? []).filter(
            ({ startMs }) => {
                const shownMs = epgDisplayTimeMs(startMs, offset);
                return shownMs >= fromMs && shownMs < window.toMs;
            }
        );
    }
    try {
        localStorage.setItem(TONIGHT_KEPT_KEY, JSON.stringify(kept));
    } catch {
        // A full storage: asked again at the next opening.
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
