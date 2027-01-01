import { signal } from '@angular/core';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import type { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';
import {
    XtreamLiveStartOver,
    type XtreamLiveStartOverSource,
} from './xtream-live-start-over';

// Idea 17 (CHOISIES.md:80-83, C105): « Revoir depuis le début » — the
// programme on air on the channel Direct plays, replayed from its start out
// of the channel's archive, then the broadcast back.
const NOW_MS = Date.UTC(2026, 10, 22, 19, 0, 0);
const NOW_S = NOW_MS / 1000;
const MINUTE = 60;

const archived = {
    xtream_id: 10_000,
    title: 'Timezone News',
    tv_archive: 1,
    tv_archive_duration: 3,
} as XtreamLiveChannelItem;

function programme(
    title: string,
    startMinutes: number,
    stopMinutes: number
): EpgProgram {
    const start = NOW_S + startMinutes * MINUTE;
    const stop = NOW_S + stopMinutes * MINUTE;
    return {
        channel: 'channel-10000.mock',
        title,
        start: new Date(start * 1000).toISOString(),
        stop: new Date(stop * 1000).toISOString(),
        startTimestamp: start,
        stopTimestamp: stop,
        desc: null,
        category: null,
    };
}

describe('XtreamLiveStartOver (idea 17)', () => {
    const liveChannel = signal<XtreamLiveChannelItem | null>(archived);
    const programOnAir = signal<EpgProgram | null>(null);
    const archiveProgram = signal<EpgProgram | null>(null);
    const nowMs = signal(NOW_MS);
    const offsetMinutes = signal(0);
    const play = jest.fn();
    const ahead = jest.fn();
    const backToLive = jest.fn();
    let host: XtreamLiveStartOver;
    let source: XtreamLiveStartOverSource;

    beforeEach(() => {
        jest.spyOn(Date, 'now').mockReturnValue(NOW_MS);
        liveChannel.set(archived);
        programOnAir.set(programme('Global Headlines', -15, 15));
        archiveProgram.set(null);
        nowMs.set(NOW_MS);
        offsetMinutes.set(0);
        play.mockClear();
        ahead.mockClear();
        backToLive.mockClear();
        host = new XtreamLiveStartOver();
        source = {
            liveChannel,
            programOnAir,
            archiveProgram,
            nowMs,
            offsetMinutes,
            play,
            ahead,
            backToLive,
        };
        host.bind(source);
    });

    afterEach(() => jest.restoreAllMocks());

    it('names the programme on air and replays it from its start, on that channel', () => {
        expect(host.programTitle()).toBe('Global Headlines');

        host.startOver();

        expect(play).toHaveBeenCalledTimes(1);
        expect(play).toHaveBeenCalledWith(programOnAir(), archived);

        // The same, told as its button goes down
        // (5-EMISSION-PASSEE-DEMARRE-F5).
        const press = {} as PointerEvent;
        host.startOverAhead(press);
        programOnAir.set(null);
        host.startOverAhead(press);
        expect(ahead.mock.calls).toEqual([
            [press, play.mock.calls[0][0], archived],
        ]);
    });

    it('offers nothing before Direct binds it', () => {
        const unbound = new XtreamLiveStartOver();

        expect(unbound.programTitle()).toBeNull();
        expect(unbound.replaying()).toBe(false);
        unbound.startOver();
        unbound.backToLive();
    });

    it.each([
        ['no channel plays live', () => liveChannel.set(null)],
        [
            'the channel keeps no archive',
            () => liveChannel.set({ ...archived, tv_archive: 0 }),
        ],
        [
            'the archive window is empty',
            () => liveChannel.set({ ...archived, tv_archive_duration: 0 }),
        ],
        ['the guide has no programme on air', () => programOnAir.set(null)],
        [
            'the programme has ended',
            () => programOnAir.set(programme('Earlier Bulletin', -75, -15)),
        ],
        [
            'the programme has not started',
            () => programOnAir.set(programme('Market Wrap', 15, 45)),
        ],
        [
            'its start is older than the archive window',
            () => programOnAir.set(programme('Marathon', -4 * 24 * 60, 60)),
        ],
        [
            'it has no title to show',
            () => programOnAir.set(programme('  ', -15, 15)),
        ],
    ])('offers nothing when %s', (_case, arrange) => {
        arrange();

        expect(host.programTitle()).toBeNull();
        host.startOver();
        expect(play).not.toHaveBeenCalled();
    });

    it('reads the programme on air on the provider clock, and follows Direct’s tick', () => {
        // The guide's times run an hour ahead of this machine.
        offsetMinutes.set(60);
        programOnAir.set(programme('Early Show', -90, -30));
        expect(host.programTitle()).toBe('Early Show');

        nowMs.set(NOW_MS + 31 * MINUTE * 1000);
        expect(host.programTitle()).toBeNull();
    });

    it('offers the broadcast back while it replays a programme that was on air, past its end too', () => {
        const replay = programme('Global Headlines', -15, 15);
        archiveProgram.set(replay);
        expect(host.replaying()).toBe(true);

        // The broadcast moves on, and something makes Direct read it again
        // (here its guide offset): the same replay keeps its way back.
        jest.spyOn(Date, 'now').mockReturnValue(NOW_MS + 20 * MINUTE * 1000);
        offsetMinutes.set(1);
        expect(host.replaying()).toBe(true);
        host.backToLive();
        expect(backToLive).toHaveBeenCalledTimes(1);

        // Another archive, judged anew: by now this one has ended.
        archiveProgram.set(programme('Global Headlines', -15, 15));
        expect(host.replaying()).toBe(false);
    });

    it('does not count a programme that had already ended as a replay', () => {
        archiveProgram.set(programme('Earlier Bulletin', -75, -15));

        expect(host.replaying()).toBe(false);
        host.backToLive();
        expect(backToLive).not.toHaveBeenCalled();

        // On a phone, nothing else goes back to the broadcast (6.5).
        host.bind({ ...source, alone: () => true });
        expect(host.replaying()).toBe(true);
        host.backToLive();
        expect(backToLive).toHaveBeenCalledTimes(1);
        archiveProgram.set(null);
        expect(host.replaying()).toBe(false);
    });
});
