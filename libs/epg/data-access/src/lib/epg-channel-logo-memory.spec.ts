import { TestBed } from '@angular/core/testing';
import { PlaylistsService, SettingsStore } from '@iptvnator/services';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import type { EpgChannelMetadata } from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { firstValueFrom, of } from 'rxjs';
import { EpgRuntimeBridgeService } from './epg-runtime-bridge.service';
import { EpgService } from './epg.service';

// The lock of 5-DIRECT-M3U-REVENU-LOGOS-DU-GUIDE-F4: nothing was kept of the
// guide's logos, and each visit to Direct came with the channels' letters.
describe('EpgChannelLogoMemory, behind EpgService', () => {
    type Answer = Record<string, EpgChannelMetadata | null>;
    const own = { sourceUrls: ['https://playlist.example/guide.xml'] };
    const getChannelMetadata = jest.fn<Promise<Answer>, [string[]]>();
    let settingsGuides: string[];
    let service: EpgService;

    const logoOf = (id: string, iconUrl: string | null) => ({
        [id]: { id, displayName: id, iconUrl },
    });
    const ask = (options?: typeof own) =>
        firstValueFrom(
            service.getChannelMetadataForChannels(['news', 'sport'], options)
        );
    const last = (options?: typeof own) =>
        Array.from(service.lastChannelLogos(options));

    beforeEach(() => {
        settingsGuides = [];
        getChannelMetadata.mockReset();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: {
                        getChannelMetadata,
                        supportsChannelMetadata: true,
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        getSettings: () => ({ epgUrl: settingsGuides }),
                        resolvedEpgOffsetMinutes: () => 0,
                    },
                },
                {
                    provide: PlaylistsService,
                    useValue: { getAllPlaylists: () => of([]) },
                },
                { provide: LazySnackBar, useValue: {} },
                { provide: TranslateService, useValue: {} },
            ],
        });
        service = TestBed.inject(EpgService);
    });

    it('says at once the logos its guides gave last, those of no other', async () => {
        expect(last(own)).toEqual([]);
        getChannelMetadata.mockResolvedValue({
            ...logoOf('news', ' news.png '),
            ...logoOf('sport', null),
        });
        await ask(own);
        expect(last(own)).toEqual([['news', 'news.png']]);

        // The Settings' guides are another question, alone or behind its own.
        expect(last()).toEqual([]);
        settingsGuides = ['https://settings.example/guide.xml'];
        expect(last(own)).toEqual([]);
        settingsGuides = [];

        // The next answer has the last word: a logo gone, another come.
        getChannelMetadata.mockResolvedValue(logoOf('sport', 'sport.png'));
        await ask(own);
        expect(last(own)).toEqual([['sport', 'sport.png']]);
    });

    it('forgets them with the guide, and an answer it was still waiting for', async () => {
        getChannelMetadata.mockResolvedValue(logoOf('news', 'old.png'));
        await ask();
        expect(last()).toEqual([['news', 'old.png']]);

        const waiting = ask();
        service.clearCache();
        expect(last()).toEqual([]);
        // Good for whoever asked, not to be remembered.
        expect((await waiting).get('news')?.iconUrl).toBe('old.png');
        expect(last()).toEqual([]);

        getChannelMetadata.mockResolvedValue(logoOf('news', 'new.png'));
        await ask();
        expect(last()).toEqual([['news', 'new.png']]);
    });
});
