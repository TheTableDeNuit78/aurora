import {
    isHevcName,
    type XtreamLiveLines,
} from '@iptvnator/portal/xtream/data-access';
import type {
    EpgProgram,
    ProgrammeSearchHit,
} from '@iptvnator/shared/interfaces';
import type {
    EpgGuideSearchHit,
    EpgGuideSearchUpdate,
} from '@iptvnator/ui/epg';
import {
    type injectXtreamGuideSchedules,
    isNewGuideSearchMatch,
    isSameAiring,
    scheduleKey,
    searchGuideProgrammes,
} from './xtream-guide-schedules';
import {
    xtreamCategoryKey,
    type XtreamLiveChannelItem,
} from './xtream-live-channel-navigation.service';

const SEARCH_LIMIT = 20;

type Channels = readonly XtreamLiveChannelItem[];

export interface XtreamGuideSearch {
    readonly playlistId: string | undefined;
    readonly query: string;
    /** Now, at the provider's clock (`epgProviderClockMs`). */
    readonly nowMs: number;
    /** The channels looked at, and whether they are every one of them. */
    readonly scoped: Channels;
    readonly looksAtAll: boolean;
    readonly items: Channels;
    /** Direct's lines: `items` holds every version of a channel (idea 44). */
    readonly lines: Pick<
        XtreamLiveLines,
        'oneLine' | 'linesOf' | 'rowsOf' | 'lineOf'
    >;
    readonly reader: ReturnType<
        ReturnType<typeof injectXtreamGuideSchedules>['reader']
    >;
    readonly hitOf: (
        channel: XtreamLiveChannelItem,
        program: EpgProgram
    ) => EpgGuideSearchHit;
    readonly report?: (update: EpgGuideSearchUpdate) => void;
    /** Resolves once the typing pauses: no channel is read before. */
    readonly typed?: Promise<void>;
    /** The reading of the guide on this PC under way, from one search to the next. */
    readonly turn: { reading: Promise<void> | null };
}

/** A programme the guide on this PC gave, and every channel it is on. */
interface FoundHere {
    readonly channel: XtreamLiveChannelItem;
    readonly isScoped: boolean;
    readonly program: EpgProgram;
    readonly shownOn: ReadonlySet<number>;
}

function programOf(
    { title, description, start, stop }: ProgrammeSearchHit,
    { epg_channel_id }: XtreamLiveChannelItem
): EpgProgram {
    return {
        title,
        desc: description,
        start,
        stop,
        channel: epg_channel_id ?? '',
        category: null,
        startTimestamp: Date.parse(start) / 1000,
        stopTimestamp: Date.parse(stop) / 1000,
    };
}

/** The streams of these channels, in every version. */
function streamIdsOf(
    rows: Channels,
    { rowsOf }: XtreamGuideSearch['lines']
): Set<number> {
    const ids = new Set<number>();
    for (const row of rows) {
        ids.add(row.xtream_id);
        for (const { xtream_id } of rowsOf(row)) ids.add(xtream_id);
    }
    return ids;
}

/**
 * The channel each programme opens on: one looked at first, then one the guide
 * lists, and not in HEVC when another shows it too, as « À la télé » does. The
 * row looked at stays the very one it is (a favorite is an exact version),
 * even when the programme is in the guide of a sister (idea 44); elsewhere, it
 * is the version the channel's line shows.
 */
function channelPicker({ scoped, items, lines }: XtreamGuideSearch) {
    const place = (categoryId: string | number | undefined, id: number) =>
        `${xtreamCategoryKey(categoryId)}:${id}`;
    const placeOf = ({ category_id, xtream_id }: XtreamLiveChannelItem) =>
        place(category_id, xtream_id);
    const byPlace = (rows: Channels) =>
        new Map(rows.map((row) => [placeOf(row), row]));
    const looked = byPlace(scoped);
    const listed = byPlace(items);
    return ({
        channels,
    }: ProgrammeSearchHit): Omit<FoundHere, 'program'> | null => {
        const found: XtreamLiveChannelItem[] = [];
        const inHevc: XtreamLiveChannelItem[] = [];
        for (const { categoryId, xtreamId, title } of channels) {
            const at = place(categoryId, xtreamId);
            const row = looked.get(at) ?? listed.get(at);
            if (row) (isHevcName(title) ? inHevc : found).push(row);
        }
        found.push(...inHevc);
        // A channel the guide does not list (a section title) opens nothing.
        if (found.length === 0) return null;
        const shownOn = streamIdsOf(found, lines);
        for (const { xtreamId } of channels) shownOn.add(xtreamId);
        const inScope = (rows: Channels) =>
            rows.find((row) => looked.has(placeOf(row)));
        let own = inScope(found);
        for (const row of found) own ??= inScope(lines.rowsOf(row));
        return {
            channel: own ?? lines.lineOf(found[0]),
            isScoped: !!own,
            shownOn,
        };
    };
}

/**
 * Idea 57: what the guide already on this PC finds, by its word index — on
 * now first, then to come. `null` where there is no such guide to ask. An
 * error finds nothing: the channels are read all the same.
 *
 * The app's database runs its queries in line and never drops one: a letter
 * every 30 ms (Backspace held) against 9 to 118 ms a query would leave the
 * last word behind all the others. So one is sent at a time, and of the
 * letters typed meanwhile only the last is asked, as in the Search.
 */
function searchThisPc(asking: XtreamGuideSearch): Promise<FoundHere[]> | null {
    const {
        playlistId,
        query,
        nowMs,
        scoped,
        looksAtAll,
        lines,
        reader,
        turn,
    } = asking;
    const search = window.electron?.dbSearchProgrammes;
    if (!search || !playlistId) return null;
    const free = () => {
        turn.reading = null;
    };
    const read = async () => {
        while (turn.reading) {
            await turn.reading;
            reader.checkCurrent();
        }
        const asked = search({
            playlistId,
            term: query,
            nowMs,
            excludeHidden: true,
            // A line may show the guide of a version it does not name.
            ahead: looksAtAll ? [] : [...streamIdsOf(scoped, lines)],
        });
        turn.reading = asked.then(free, free);
        const answers = await asked;
        if (answers.length === 0) return [];
        const pick = channelPicker(asking);
        return answers.reduce<FoundHere[]>((found, answer) => {
            const picked = pick(answer);
            if (picked)
                found.push({
                    ...picked,
                    program: programOf(answer, picked.channel),
                });
            return found;
        }, []);
    };
    return read().catch(() => []);
}

/**
 * The programme search of an account's guide. The guide on this PC answers
 * first, at each letter and for every channel it knows. Then, the typing
 * paused and the list not full, the channels are read one by one, as before
 * it, for what it does not give: a word's middle, a description, a programme
 * gone by, a channel it does not know — most of an account's, the provider
 * asked for each.
 *
 * What is looked at keeps its place: its channels are read to the last, or to
 * the limit, whatever was found elsewhere. The lines on screen never move
 * under the mouse: the next one goes below them, in the place of the last one
 * found elsewhere when the list is full.
 */
export async function searchXtreamGuide(
    search: XtreamGuideSearch
): Promise<EpgGuideSearchHit[]> {
    const { query, scoped, items, lines, reader, hitOf, report, typed } =
        search;
    const { order, read, checkCurrent } = reader;
    const asked = searchThisPc(search);

    const hits: EpgGuideSearchHit[] = [];
    /** For each line of `hits`, whether its channel is one looked at. */
    const scopedLines: boolean[] = [];
    const isFull = (isScoped: boolean) =>
        (isScoped ? scopedLines.filter(Boolean) : scopedLines).length ===
        SEARCH_LIMIT;
    const add = (
        channel: XtreamLiveChannelItem,
        program: EpgProgram,
        isScoped: boolean
    ) => {
        if (hits.length === SEARCH_LIMIT) {
            const last = scopedLines.lastIndexOf(false);
            hits.splice(last, 1);
            scopedLines.splice(last, 1);
        }
        hits.push(hitOf(channel, program));
        scopedLines.push(isScoped);
    };

    const here = asked ? await asked : [];
    if (asked) checkCurrent();
    here.forEach(({ channel, program, isScoped }, index) => {
        // Two versions with a guide each: said once, on one line or on two
        // rows looked at (both in Favorites).
        const isTold = here
            .slice(0, index)
            .some(
                ({ program: said, shownOn }) =>
                    shownOn.has(channel.xtream_id) &&
                    isSameAiring(said, program)
            );
        if (!isTold) add(channel, program, isScoped);
    });
    // The rest of the account: each channel once, none of those looked at.
    let rest = items;
    if (lines.oneLine()) {
        const looked = streamIdsOf(scoped, lines);
        rest = lines
            .linesOf(items)
            .filter(({ xtream_id }) => !looked.has(xtream_id));
    }
    if (hits.length > 0) {
        const { size } = new Set([...scoped, ...rest].map(scheduleKey));
        report?.({ matches: hits.slice(), checked: 0, total: size });
    }
    // Full: no channel has a line to add.
    if (isFull(scoped.length > 0)) return hits;
    if (typed) {
        await typed;
        checkCurrent();
    }

    const catalog = new Map<
        string,
        { channel: XtreamLiveChannelItem; isScoped: boolean }
    >();
    // In each, this PC's channels first.
    for (const rows of [scoped, rest]) {
        const listed = rows.filter((item) => !catalog.has(scheduleKey(item)));
        const ordered = order(listed, (item) => item);
        for (const channel of ordered ? await ordered : listed) {
            const key = scheduleKey(channel);
            if (!catalog.has(key))
                catalog.set(key, { channel, isScoped: rows === scoped });
        }
    }

    /** Read again on another channel of the same programme: said already. */
    const isSaid = (channel: XtreamLiveChannelItem, program: EpgProgram) =>
        here.some(
            ({ program: said, shownOn }) =>
                isSameAiring(said, program) &&
                (shownOn.has(channel.xtream_id) ||
                    (!!said.desc && said.desc === program.desc?.trim()))
        );

    let checked = 0;
    let failed = false;
    for (const { channel, isScoped } of catalog.values()) {
        if (isFull(isScoped)) break;
        const programs = await read(channel).catch(() => {
            checkCurrent();
            failed = true;
            return [];
        });
        const channelId = String(channel.xtream_id);
        for (const program of searchGuideProgrammes(programs, query)) {
            if (
                !isNewGuideSearchMatch(channelId, program, hits) ||
                isSaid(channel, program)
            )
                continue;
            add(channel, program, isScoped);
            if (isFull(isScoped)) break;
        }
        checked++;
        report?.({ matches: hits.slice(), checked, total: catalog.size });
    }
    if (failed && !hits.length)
        throw new Error('Programme search could not check the catalogue');
    return hits;
}
