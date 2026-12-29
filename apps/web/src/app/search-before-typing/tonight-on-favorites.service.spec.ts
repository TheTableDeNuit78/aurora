import { TestBed } from '@angular/core/testing';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { StreamResolverService } from '@iptvnator/portal/shared/data-access';
import { SettingsStore } from '@iptvnator/services';
import type { EpgItem, PortalActivityItem } from '@iptvnator/shared/interfaces';
import {
    TONIGHT_CHANNEL_LIMIT,
    tonightChannelId,
    TonightOnFavoritesService,
} from './tonight-on-favorites.service';

/** 20 Nov 2026 at hh:mm, local time. */
function at(hours: number, minutes = 0, day = 20): number {
    return new Date(2026, 10, day, hours, minutes).getTime();
}

function m3u(title: string, key: string): PortalActivityItem {
    return {
        id: `https://media.example.test/${key}.m3u8`,
        title,
        type: 'live',
        playlist_id: 'liste',
        category_id: '',
        xtream_id: '',
        epg_lookup_key: key,
        source: 'm3u',
    } as PortalActivityItem;
}

function xtream(title: string, streamId: number): PortalActivityItem {
    return {
        id: streamId,
        title,
        type: 'live',
        playlist_id: 'compte',
        category_id: '7',
        xtream_id: streamId,
        poster_url: `https://logo.example.test/${streamId}.png`,
        source: 'xtream',
    } as PortalActivityItem;
}

function epgItem(title: string, startMs: number): EpgItem {
    return {
        id: '0',
        epg_id: '',
        title,
        lang: 'fr',
        start: new Date(startMs).toISOString(),
        end: '',
        stop: '',
        description: '',
        channel_id: '',
        start_timestamp: String(Math.floor(startMs / 1000)),
        stop_timestamp: '',
    };
}

describe('TonightOnFavoritesService', () => {
    let service: TonightOnFavoritesService;
    let offset: number;
    const getProgramsForChannels = jest.fn();
    const loadEpgItems = jest.fn();

    beforeEach(() => {
        offset = 0;
        getProgramsForChannels.mockReset().mockResolvedValue({});
        loadEpgItems.mockReset().mockResolvedValue([]);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: { getProgramsForChannels },
                },
                { provide: StreamResolverService, useValue: { loadEpgItems } },
                {
                    provide: SettingsStore,
                    useValue: { resolvedEpgOffsetMinutes: () => offset },
                },
            ],
        });
        service = TestBed.inject(TonightOnFavoritesService);
    });

    it('asks the guide once for every M3U favourite, over tonight at the provider clock', async () => {
        offset = 60;
        getProgramsForChannels.mockResolvedValue({
            'cine-rivage': [
                {
                    title: 'Trois Lunes',
                    start: new Date(at(20, 5)).toISOString(),
                    stop: '',
                    channel: 'cine-rivage',
                    desc: null,
                    category: null,
                },
            ],
        });
        const rivage = m3u('FR - CINÉ RIVAGE HD', 'cine-rivage');

        const channels = await service.load(
            [rivage, m3u('Rivage bis', 'cine-rivage')],
            at(19, 5)
        );

        expect(getProgramsForChannels).toHaveBeenCalledTimes(1);
        // Tonight is 19:05 → midnight on the reader's clock; the provider's
        // own clock is an hour behind it.
        expect(getProgramsForChannels).toHaveBeenCalledWith({
            channelIds: ['cine-rivage'],
            fromMs: at(18, 5),
            toMs: at(23),
        });
        expect(channels[0]).toEqual({
            id: tonightChannelId(rivage),
            name: 'FR - CINÉ RIVAGE HD',
            logo: null,
            programmes: [{ title: 'Trois Lunes', startMs: at(20, 5) }],
        });
        expect(channels[1].programmes).toHaveLength(1);
        expect(loadEpgItems).not.toHaveBeenCalled();
        expect(service.offsetMinutes()).toBe(60);
    });

    it('reads an Xtream favourite through the resolver the guide pages use', async () => {
        loadEpgItems.mockResolvedValue([
            epgItem('Les Cartographes', at(22, 40)),
        ]);
        const onde = xtream('FR - ONDE 7 HEVC', 4107);

        const [channel] = await service.load([onde], at(19, 5));

        expect(loadEpgItems).toHaveBeenCalledWith(
            expect.objectContaining({
                sourceType: 'xtream',
                playlistId: 'compte',
                xtreamId: 4107,
                contentType: 'live',
            })
        );
        expect(channel).toEqual({
            id: tonightChannelId(onde),
            name: 'FR - ONDE 7 HEVC',
            logo: 'https://logo.example.test/4107.png',
            programmes: [{ title: 'Les Cartographes', startMs: at(22, 40) }],
        });
        expect(getProgramsForChannels).not.toHaveBeenCalled();
    });

    it('reads the first favourite channels only, and nothing else than channels', async () => {
        const many = Array.from(
            { length: TONIGHT_CHANNEL_LIMIT + 3 },
            (_, index) => xtream(`Chaîne ${index}`, 100 + index)
        );
        const film = {
            ...xtream('Un film', 9),
            type: 'movie',
        } as PortalActivityItem;

        const channels = await service.load([film, ...many], at(19, 5));

        expect(channels).toHaveLength(TONIGHT_CHANNEL_LIMIT);
        expect(loadEpgItems).toHaveBeenCalledTimes(TONIGHT_CHANNEL_LIMIT);
        expect(channels[0].name).toBe('Chaîne 0');
    });

    it('keeps a guide that fails quiet: that channel has nothing tonight', async () => {
        loadEpgItems.mockRejectedValue(new Error('portal down'));
        getProgramsForChannels.mockRejectedValue(new Error('no database'));

        const channels = await service.load(
            [xtream('Onde', 1), m3u('Rivage', 'rivage')],
            at(19, 5)
        );

        expect(channels.map((channel) => channel.programmes)).toEqual([[], []]);
    });

    it('reads the guides again only for other favourites or five minutes later', async () => {
        const favourites = [xtream('Onde', 1)];

        await service.load(favourites, at(19, 5));
        await service.load([...favourites], at(19, 9));
        expect(loadEpgItems).toHaveBeenCalledTimes(1);

        await service.load([xtream('Autre', 2)], at(19, 9));
        expect(loadEpgItems).toHaveBeenCalledTimes(2);

        await service.load([xtream('Autre', 2)], at(19, 15));
        expect(loadEpgItems).toHaveBeenCalledTimes(3);
    });

    it('asks nothing without a favourite channel', async () => {
        expect(await service.load([], at(19, 5))).toEqual([]);
        expect(loadEpgItems).not.toHaveBeenCalled();
        expect(getProgramsForChannels).not.toHaveBeenCalled();
    });
});
