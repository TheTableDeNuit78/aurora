import { faker } from '@faker-js/faker';
import { RawCategory } from './categories.generator.js';
import { DRAW, stableUnit } from './stable-draw.js';

export interface RawLiveStream {
    num: number;
    name: string;
    stream_type: 'live';
    stream_id: number;
    stream_icon: string;
    epg_channel_id: string;
    added: string;
    category_id: string;
    custom_sid: string;
    direct_source: string;
    tv_archive: number;
    tv_archive_duration: number;
    rating_imdb: string;
}

export interface RawEpgListing {
    id: string;
    epg_id: string;
    title: string;       // base64-encoded
    lang: string;
    start: string;
    end: string;
    description: string; // base64-encoded
    channel_id: string;
    start_timestamp: string;
    stop_timestamp: string;
}

export const LIVE_STREAM_ID_BASE = 10_000;
const EPG_SLOT_MINUTES = 30;
const EPG_PREVIOUS_DAYS = 2;
const EPG_NEXT_DAYS = 3;
const EPG_SLOTS =
    ((EPG_PREVIOUS_DAYS + EPG_NEXT_DAYS) * 24 * 60) / EPG_SLOT_MINUTES;

type BuildLiveStreamOptions = {
    num: number;
    name: string;
    streamId: number;
    categoryId: string;
    epgChannelId?: string;
    tvArchive?: number;
    tvArchiveDuration?: number;
};

type BuildEpgListingOptions = {
    id: string;
    epgId: string;
    title: string;
    description: string;
    startTimestamp: number;
    stopTimestamp: number;
    channelId: string;
    rawStringOffsetSeconds?: number;
    lang?: string;
};

export function generateLiveStreams(
    categories: RawCategory[],
    itemsPerCategory: number
): RawLiveStream[] {
    const streams: RawLiveStream[] = [];
    let num = 1;

    for (const cat of categories) {
        for (let i = 0; i < itemsPerCategory; i++) {
            const streamId = LIVE_STREAM_ID_BASE + streams.length;
            streams.push(
                buildLiveStream({
                    num: num++,
                    name: `${faker.company.name()} TV`,
                    streamId,
                    categoryId: cat.category_id,
                })
            );
        }
    }
    return streams;
}

/** Generate EPG listings for a single stream_id. Returns base64-encoded title/description. */
export function generateEpgListings(streamId: number): RawEpgListing[] {
    const listings: RawEpgListing[] = [];
    const nowSec = Math.floor(Date.now() / 1000);
    const startOffset = -EPG_PREVIOUS_DAYS * 24 * 60 * 60;

    for (let i = 0; i < EPG_SLOTS; i++) {
        const startTs = nowSec + startOffset + i * EPG_SLOT_MINUTES * 60;
        const stopTs = startTs + EPG_SLOT_MINUTES * 60;
        const title = faker.company.catchPhrase();
        const description = faker.lorem.sentence();

        listings.push(
            buildEpgListing({
                id: String(streamId * 100 + i),
                epgId: `channel-${streamId}.mock`,
                title,
                description,
                startTimestamp: startTs,
                stopTimestamp: stopTs,
                channelId: `channel-${streamId}.mock`,
            })
        );
    }
    return listings;
}

/**
 * A guide its provider stopped filling six days ago: `get_short_epg` and
 * `get_simple_data_table` both still answer with its last programme, long
 * over.
 */
export function generateStoppedEpgListings(streamId: number): RawEpgListing[] {
    const startTimestamp = Math.floor(Date.now() / 1000) - 6 * 24 * 60 * 60;
    return [
        buildEpgListing({
            id: `${streamId}-stopped`,
            epgId: `channel-${streamId}.mock`,
            title: 'Last Week Premiere',
            description: 'Last programme of a guide that has stopped.',
            startTimestamp,
            stopTimestamp: startTimestamp + 2 * 60 * 60,
            channelId: `channel-${streamId}.mock`,
        }),
    ];
}

/** The programme on air in {@link generateClockAlignedEpgListings}, from its even hour, before the margins. */
const CLOCK_ALIGNED_ON_AIR_MINUTES = 210;
/** How far that programme starts before its even hour and runs past its length. */
const CLOCK_ALIGNED_MARGIN_MINUTES = 5;

/**
 * EPG listings laid out on the local clock rather than on the moment of the
 * first request, for the playback journey (J3,
 * docs/architecture/performance-journeys.md). The programme on air starts
 * {@link CLOCK_ALIGNED_MARGIN_MINUTES} before the even local hour at or
 * before `nowMs` and runs {@link CLOCK_ALIGNED_ON_AIR_MINUTES} plus that
 * margin past it (3 h 40 in all, its middle at 45 past the odd hour); the
 * others are half-hour programmes on the half hours, the two beside it
 * shortened by that margin, over the same two days back and three ahead as
 * {@link generateEpgListings}.
 *
 * The guide ribbon centres on the middle of the programme on air
 * (`nowCentreMs` in libs/ui/epg), renders the blocks within one viewport
 * width of it each side and the ticks (one every two hours from local
 * midnight, a day divider in place of midnight's) within that plus a label's
 * room on the left. With programmes laid out from the first request, that
 * middle sat anywhere between two ticks, so the ticks, dividers and blocks the
 * ribbon renders changed with the minute the mock started (J3: 1,198 DOM
 * mutations to `playing` in a run started at 06:01 on 28 Nov 2026, 1,201 from
 * the same app code at 06:32). Here it is always 45 past an odd hour: on the
 * journey's 581 px ribbon, both edges of the tick range then fall about
 * 40 minutes from a tick and those of the block range 13 minutes from a
 * block's edge, at any time of day (clock-aligned-epg.spec.ts). The margin
 * after the programme keeps a guide fetched just before an even hour right
 * for an hour and a half after it.
 */
export function generateClockAlignedEpgListings(
    streamId: number,
    nowMs: number
): RawEpgListing[] {
    const onAir = new Date(nowMs);
    onAir.setMinutes(0, 0, 0);
    onAir.setHours(onAir.getHours() - (onAir.getHours() % 2));
    const evenHourSec = Math.floor(onAir.getTime() / 1000);
    const slotSec = EPG_SLOT_MINUTES * 60;
    const marginSec = CLOCK_ALIGNED_MARGIN_MINUTES * 60;
    const onAirSec = CLOCK_ALIGNED_ON_AIR_MINUTES * 60;
    const before = (EPG_PREVIOUS_DAYS * 24 * 60) / EPG_SLOT_MINUTES;
    const after =
        (EPG_NEXT_DAYS * 24 * 60 - CLOCK_ALIGNED_ON_AIR_MINUTES) /
        EPG_SLOT_MINUTES;

    const spans: Array<[number, number]> = [];
    for (let i = before; i >= 1; i--) {
        const start = evenHourSec - i * slotSec;
        spans.push([
            start,
            i === 1 ? evenHourSec - marginSec : start + slotSec,
        ]);
    }
    spans.push([evenHourSec - marginSec, evenHourSec + onAirSec + marginSec]);
    for (let i = 0; i < after; i++) {
        const start = evenHourSec + onAirSec + i * slotSec;
        spans.push([i === 0 ? start + marginSec : start, start + slotSec]);
    }

    return spans.map(([startTimestamp, stopTimestamp], i) =>
        buildEpgListing({
            id: String(streamId * 100 + i),
            epgId: `channel-${streamId}.mock`,
            title: faker.company.catchPhrase(),
            description: faker.lorem.sentence(),
            startTimestamp,
            stopTimestamp,
            channelId: `channel-${streamId}.mock`,
        })
    );
}

export function buildLiveStream(
    options: BuildLiveStreamOptions
): RawLiveStream {
    const {
        num,
        name,
        streamId,
        categoryId,
        epgChannelId = `channel-${streamId}.mock`,
        tvArchive = 1,
        tvArchiveDuration = 3,
    } = options;

    return {
        num,
        name,
        stream_type: 'live',
        stream_id: streamId,
        stream_icon: `https://picsum.photos/seed/live-${streamId}/100/100`,
        epg_channel_id: epgChannelId,
        added: String(
            Math.floor(
                Date.now() / 1000 - stableUnit(streamId, DRAW.liveAdded) * 1e7
            )
        ),
        category_id: categoryId,
        custom_sid: '',
        direct_source: '',
        tv_archive: tvArchive,
        tv_archive_duration: tvArchiveDuration,
        rating_imdb: (stableUnit(streamId, DRAW.liveRating) * 3 + 6).toFixed(1),
    };
}

export function buildEpgListing(
    options: BuildEpgListingOptions
): RawEpgListing {
    const {
        id,
        epgId,
        title,
        description,
        startTimestamp,
        stopTimestamp,
        channelId,
        rawStringOffsetSeconds = 0,
        lang = 'en',
    } = options;

    return {
        id,
        epg_id: epgId,
        title: Buffer.from(title).toString('base64'),
        lang,
        start: formatXtreamDateTime(
            startTimestamp + rawStringOffsetSeconds
        ),
        end: formatXtreamDateTime(stopTimestamp + rawStringOffsetSeconds),
        description: Buffer.from(description).toString('base64'),
        channel_id: channelId,
        start_timestamp: String(startTimestamp),
        stop_timestamp: String(stopTimestamp),
    };
}

function formatXtreamDateTime(timestampSeconds: number): string {
    return new Date(timestampSeconds * 1000)
        .toISOString()
        .replace('T', ' ')
        .replace('.000Z', '');
}
