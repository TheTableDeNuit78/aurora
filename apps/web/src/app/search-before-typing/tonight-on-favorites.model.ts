import {
    channelNameWithoutFrames,
    epgDisplayTimeMs,
} from '@iptvnator/shared/interfaces';
import { channelInitials } from '@iptvnator/shared/m3u-utils';
import {
    BEFORE_TYPING,
    type SearchTextKey,
} from './search-before-typing.model';

/** « Ce soir à la télé, de tes favoris » shows three lines, as the mock-up. */
export const TONIGHT_LIMIT = 3;

/** The evening begins at 18:00: before, « tonight » is still to come. */
export const EVENING_START_HOUR = 18;

const MINUTE_MS = 60_000;

/** A stretch of the reader's clock, start included, end excluded. */
export interface TonightWindow {
    readonly fromMs: number;
    readonly toMs: number;
}

/** One programme of a favourite's guide, at the provider's own clock. */
export interface TonightProgramme {
    readonly title: string;
    readonly startMs: number;
}

/** A favourite channel and what its guide holds around tonight. */
export interface TonightChannel {
    readonly id: string;
    readonly name: string;
    readonly logo: string | null;
    readonly programmes: readonly TonightProgramme[];
}

/** One line of the block (mock-up `recherche.html:142-146`). */
export interface TonightRow {
    readonly id: string;
    readonly channelId: string;
    readonly title: string;
    /**
     * The channel's name without its frames, as Direct's list writes it
     * (idea 7, C104 A: « FR - FRANCE 3 FHD ◉ » → « FR - FRANCE 3 FHD »); the
     * page then drops its country head if Réglages ask it, as Direct does.
     */
    readonly channel: string;
    /** The logo slot without a picture: the letters Direct's tiles show. */
    readonly initials: string;
    readonly logo: string | null;
    /** When it starts, on the reader's clock (the Réglages offset applied). */
    readonly startMs: number;
    /** « dans 2 h », under the hour. */
    readonly in: SearchTextKey;
}

/**
 * Tonight, on the reader's clock: from 18:00 — or from now once the evening
 * has begun — to midnight. What is on air already is not « to come ».
 */
export function tonightWindow(nowMs: number): TonightWindow {
    const now = new Date(nowMs);
    const day = [now.getFullYear(), now.getMonth(), now.getDate()] as const;
    return {
        fromMs: Math.max(
            nowMs,
            new Date(day[0], day[1], day[2], EVENING_START_HOUR).getTime()
        ),
        toMs: new Date(day[0], day[1], day[2] + 1).getTime(),
    };
}

/**
 * « dans 2 h », « dans 3 h 35 », « dans 40 min »: rounded up to the minute,
 * so a programme about to start never reads « dans 0 min ».
 */
export function tonightIn(startMs: number, nowMs: number): SearchTextKey {
    const minutes = Math.max(1, Math.ceil((startMs - nowMs) / MINUTE_MS));
    if (minutes < 60) {
        return {
            key: `${BEFORE_TYPING}.TONIGHT_IN_MINUTES`,
            params: { minutes },
        };
    }
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest === 0
        ? { key: `${BEFORE_TYPING}.TONIGHT_IN_HOURS`, params: { hours } }
        : {
              key: `${BEFORE_TYPING}.TONIGHT_IN_HOURS_MINUTES`,
              params: { hours, minutes: String(rest).padStart(2, '0') },
          };
}

/**
 * When a guide row starts, in epoch milliseconds: the unix seconds an XMLTV
 * (`startTimestamp`) or an Xtream (`start_timestamp`) row carries first, then
 * its text. `NaN` when neither reads.
 */
export function programmeStartMs(row: {
    readonly start?: string | null;
    readonly startTimestamp?: number | null;
    readonly start_timestamp?: string | number | null;
}): number {
    const seconds = Number(row.startTimestamp ?? row.start_timestamp);
    if (Number.isFinite(seconds) && seconds > 0) {
        return seconds * 1000;
    }
    return row.start ? Date.parse(row.start) : NaN;
}

/**
 * What starts tonight on the favourite channels, the soonest first, three
 * at most — a channel may come twice, as in the mock-up. Every programme is
 * shifted by the Réglages offset before it is placed, as the guide does
 * (`epg-display-offset.util.ts`). No filter on films: the providers' guides
 * almost never name a programme's kind.
 */
export function buildTonightRows(
    channels: readonly TonightChannel[],
    nowMs: number,
    offsetMinutes: number,
    limit = TONIGHT_LIMIT
): TonightRow[] {
    const window = tonightWindow(nowMs);
    const seen = new Set<string>();
    const found: { row: TonightRow; order: number }[] = [];
    channels.forEach((channel, order) => {
        for (const programme of channel.programmes) {
            const title = programme.title?.trim();
            const startMs = epgDisplayTimeMs(programme.startMs, offsetMinutes);
            if (
                !title ||
                !Number.isFinite(startMs) ||
                startMs < window.fromMs ||
                startMs >= window.toMs
            ) {
                continue;
            }
            const id = `${channel.id}@${startMs}`;
            if (seen.has(id)) {
                continue;
            }
            seen.add(id);
            // R3-noms-ce-soir (seen on 30 Nov 2026 at 01:14: « FR - FRANCE 3
            // FHD ◉ · dans tes favoris »): Direct's name and letters, both
            // read on the name without its frames (`channel-list-item`).
            const name = channelNameWithoutFrames(channel.name);
            found.push({
                order,
                row: {
                    id,
                    channelId: channel.id,
                    title,
                    channel: name,
                    initials: channelInitials(name),
                    logo: channel.logo?.trim() || null,
                    startMs,
                    in: tonightIn(startMs, nowMs),
                },
            });
        }
    });
    return found
        .sort((a, b) => a.row.startMs - b.row.startMs || a.order - b.order)
        .slice(0, limit)
        .map(({ row }) => row);
}
