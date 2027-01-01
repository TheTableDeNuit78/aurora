import { Injector } from '@angular/core';
import { PlaybackHistoryGate } from '@iptvnator/playback/data-access';
import { PORTAL_PLAYBACK_POSITIONS } from '@iptvnator/portal/shared/util';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    type OtherPlayerPlace,
    phoneHandedFilm,
    type PlayerContentInfo,
} from '@iptvnator/shared/interfaces';
import { XTREAM_DATA_SOURCE } from './data-sources/xtream-data-source.interface';
import { hearPcOtherPlayer } from './pc-other-player-return';
import { hearOtherPlayer } from './phone-other-player-return';

const ADDRESS = 'http://provider.test/movie/u/p/41.mkv';
const FILM: PlayerContentInfo = {
    playlistId: 'a',
    contentXtreamId: 41,
    contentType: 'vod',
};
const EPISODE: PlayerContentInfo = {
    playlistId: 'a',
    contentXtreamId: 902,
    contentType: 'episode',
    seriesXtreamId: 77,
    seasonNumber: 1,
    episodeNumber: 2,
};
const SEEN = {
    backdropUrl: 'http://img.test/b.jpg',
    playedContent: { title: 'Synthetic film' },
};
/** Handed over at 20 minutes of 100. */
const START = 1200;
const LENGTH = 6000;
const LEFT_AT = Date.parse('2026-12-30T20:00:00Z');

/** What VLC and the phone say as it is closed. */
interface Closed {
    seconds: number;
    fileSeconds?: number;
    /** How long it was open, the phone's sleep left out. */
    openSeconds?: number;
    /** And how long it slept meanwhile. */
    sleptSeconds?: number;
}

const phone = window as unknown as { AuroraPhone?: { tell: jest.Mock } };

describe('hearOtherPlayer', () => {
    let page: EventTarget;
    let positions: {
        getPlaybackPosition: jest.Mock;
        savePlaybackPosition: jest.Mock;
    };
    let history: {
        getContentByXtreamId: jest.Mock;
        addRecentItem: jest.Mock;
        getRecentItems: jest.Mock;
    };
    let confirm: jest.Mock;
    const stopped = jest.fn();
    const announced: string[] = [];
    const announces = (event: Event) => announced.push(event.type);
    const ANNOUNCES = [
        'iptvnator-history-changed',
        'iptvnator-activity-changed',
    ];

    const injector = () =>
        Injector.create({
            providers: [
                { provide: PORTAL_PLAYBACK_POSITIONS, useValue: positions },
                { provide: XTREAM_DATA_SOURCE, useValue: history },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: false },
                },
                { provide: PlaybackHistoryGate, useValue: { confirm } },
            ],
        });
    const hear = () => hearOtherPlayer(page as Window, injector(), stopped);
    const says = (order: string, args: unknown[]) =>
        page.dispatchEvent(
            new CustomEvent('aurora:app', { detail: { order, args } })
        );
    const closes = async (
        {
            seconds,
            fileSeconds = 0,
            openSeconds = 60,
            sleptSeconds = 0,
        }: Closed,
        {
            content = FILM,
            length = LENGTH,
            seen = SEEN,
        }: {
            content?: PlayerContentInfo;
            length?: number;
            seen?: unknown;
        } = {}
    ) => {
        jest.spyOn(Date, 'now').mockReturnValueOnce(
            LEFT_AT - sleptSeconds * 1000
        );
        const film = phoneHandedFilm(
            {
                streamUrl: ADDRESS,
                startTime: START,
                contentInfo: content,
                knownDurationSeconds: length,
            },
            seen
        );
        says('otherPlayerClosed', [
            film,
            seconds,
            fileSeconds,
            LEFT_AT,
            LEFT_AT + openSeconds * 1000,
        ]);
        // The history's own chunk is loaded on the way.
        await new Promise((resolve) => setTimeout(resolve, 50));
    };

    beforeEach(() => {
        page = new EventTarget();
        phone.AuroraPhone = { tell: jest.fn() };
        positions = {
            getPlaybackPosition: jest.fn().mockResolvedValue(null),
            savePlaybackPosition: jest.fn().mockResolvedValue(undefined),
        };
        history = {
            getContentByXtreamId: jest.fn().mockResolvedValue(null),
            addRecentItem: jest.fn().mockResolvedValue(undefined),
            getRecentItems: jest.fn().mockResolvedValue([]),
        };
        confirm = jest.fn();
        stopped.mockReset();
        announced.length = 0;
        ANNOUNCES.forEach((type) => window.addEventListener(type, announces));
        hear();
    });

    afterEach(() => {
        ANNOUNCES.forEach((type) =>
            window.removeEventListener(type, announces)
        );
        delete phone.AuroraPhone;
    });

    it('asks for what the app holds once it hears it', async () => {
        const held = [
            phoneHandedFilm({ streamUrl: ADDRESS, contentInfo: FILM }, SEEN),
            2400,
            0,
            LEFT_AT,
            LEFT_AT + 60_000,
        ];
        const tell = jest.fn(() => says('otherPlayerClosed', held));
        phone.AuroraPhone = { tell };
        page = new EventTarget();
        hear();
        await new Promise((resolve) => setTimeout(resolve, 50));

        expect(tell).toHaveBeenCalledWith('hearsOtherPlayer');
        expect(positions.savePlaybackPosition).toHaveBeenCalledTimes(1);
    });

    it('writes where a film stopped, enters it in the history and says so', async () => {
        await closes({ seconds: 3000, fileSeconds: 5990 });

        expect(positions.savePlaybackPosition.mock.calls).toEqual([
            ['a', { ...FILM, positionSeconds: 3000, durationSeconds: 5990 }],
        ]);
        expect(history.addRecentItem.mock.calls).toEqual([
            [
                { id: 41, type: 'movie', providerId: 41 },
                'a',
                SEEN.backdropUrl,
                SEEN.playedContent,
            ],
        ]);
        expect(announced).toEqual(ANNOUNCES);
        expect(confirm).not.toHaveBeenCalled();
    });

    it('takes the length Aurora knows when the other player says none', async () => {
        await closes({ seconds: 3000 });
        expect(positions.savePlaybackPosition).toHaveBeenCalledWith('a', {
            ...FILM,
            positionSeconds: 3000,
            durationSeconds: LENGTH,
        });
    });

    it('enters an episode under its series', async () => {
        await closes({ seconds: 1500 }, { content: EPISODE });
        expect(positions.savePlaybackPosition).toHaveBeenCalledWith('a', {
            ...EPISODE,
            positionSeconds: 1500,
            durationSeconds: LENGTH,
        });
        expect(history.addRecentItem).toHaveBeenCalledWith(
            { id: 77, type: 'series', providerId: 77 },
            'a',
            SEEN.backdropUrl,
            SEEN.playedContent
        );
    });

    it('confirms the start our own player held, for a film it could not play', async () => {
        await closes({ seconds: 3000 }, { seen: null });
        expect(confirm).toHaveBeenCalledWith({ streamUrls: [ADDRESS] });
        expect(history.addRecentItem).not.toHaveBeenCalled();
        expect(announced).toEqual(ANNOUNCES);
    });

    it('is seen to its end when VLC forgot the place after all that was left', async () => {
        // Paused for ten minutes on the way.
        await closes({ seconds: 0, openSeconds: LENGTH - START + 600 });
        expect(positions.savePlaybackPosition).toHaveBeenCalledWith('a', {
            ...FILM,
            positionSeconds: LENGTH,
            durationSeconds: LENGTH,
        });
    });

    it.each<[string, Closed, number]>([
        [
            'no place, a second before what was left',
            { seconds: 0, openSeconds: LENGTH - START - 1 },
            LENGTH,
        ],
        [
            'no place, long after what was left: closed as it opened again',
            { seconds: 0, openSeconds: LENGTH - START + 601 },
            LENGTH,
        ],
        [
            'no place, and a length nobody knows',
            { seconds: 0, openSeconds: 20_000 },
            0,
        ],
        [
            'the clip of a provider that refuses',
            { seconds: 20, fileSeconds: 20 },
            LENGTH,
        ],
    ])('leaves the place it had: %s', async (_, closed, length) => {
        await closes(closed, { length });
        expect(positions.savePlaybackPosition).not.toHaveBeenCalled();
        expect(history.addRecentItem).not.toHaveBeenCalled();
        expect(announced).toEqual([]);
    });

    // DEFAUT-TELEPHONE-COMPTE-PLEIN-APRES-VLC-F5: his next film asked « Compte
    // plein » about another device, for the one he had just closed in VLC.
    it.each<[string, Closed, boolean]>([
        [
            'closed while it was read',
            { seconds: START + 2400, openSeconds: 2420 },
            true,
        ],
        [
            'closed soon after a jump',
            { seconds: START + 2400, openSeconds: 170 },
            true,
        ],
        ['seen to its end', { seconds: 0, openSeconds: LENGTH - START }, true],
        [
            'closed after a long pause',
            { seconds: START + 2400, openSeconds: 2400 + 180 },
            false,
        ],
        [
            'closed after a pause the phone slept through',
            { seconds: START + 2400, openSeconds: 2400, sleptSeconds: 180 },
            false,
        ],
        [
            'closed after a jump that may hide a pause',
            { seconds: START + 2400, openSeconds: 600 },
            false,
        ],
        ['cut on the way', { seconds: 0, openSeconds: 2400 }, false],
        ['refused', { seconds: 20, fileSeconds: 20 }, false],
    ])('says whether its place is still his: %s', async (_, closed, his) => {
        await closes(closed);
        const at = LEFT_AT + (closed.openSeconds ?? 60) * 1000;
        expect(stopped.mock.calls).toEqual(his ? [[ADDRESS, at]] : []);
    });

    it('leaves a newer place, and another order', async () => {
        positions.getPlaybackPosition.mockResolvedValue({
            positionSeconds: 4000,
            updatedAt: new Date(LEFT_AT + 120_000).toISOString(),
        });
        await closes({ seconds: 3000 });
        expect(positions.savePlaybackPosition).not.toHaveBeenCalled();

        announced.length = 0;
        says('takeBack', []);
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(announced).toEqual([]);
    });

    it('keeps the place when the history refuses the film', async () => {
        history.addRecentItem.mockRejectedValue(new Error('storage'));
        await closes({ seconds: 3000 });
        expect(positions.savePlaybackPosition).toHaveBeenCalledTimes(1);
        expect(announced).toEqual(ANNOUNCES);
    });

    it('writes each place his PC says, and enters the film in the history at the first and the last', async () => {
        let places!: (place: OtherPlayerPlace) => void;
        hearPcOtherPlayer((callback) => {
            places = callback;
            return () => undefined;
        }, injector());
        const film = phoneHandedFilm(
            { streamUrl: ADDRESS, startTime: START, contentInfo: FILM },
            SEEN
        ) as string;
        const kept = async (seconds: number, goesOn: boolean) => {
            positions.savePlaybackPosition.mockClear();
            history.addRecentItem.mockClear();
            announced.length = 0;
            places({
                film,
                seconds,
                fileSeconds: 5990,
                since: LEFT_AT,
                at: LEFT_AT + 60_000,
                goesOn,
            });
            await new Promise((resolve) => setTimeout(resolve, 50));
            return [
                positions.savePlaybackPosition.mock.calls,
                history.addRecentItem.mock.calls.length,
                announced,
            ];
        };
        const at = (positionSeconds: number) => [
            ['a', { ...FILM, positionSeconds, durationSeconds: 5990 }],
        ];

        expect(await kept(1230, false)).toEqual([at(1230), 1, ANNOUNCES]);
        expect(await kept(1260, true)).toEqual([at(1260), 0, []]);
        expect(await kept(1285, false)).toEqual([at(1285), 1, ANNOUNCES]);
    });
});
