import { TestBed } from '@angular/core/testing';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import {
    EpgSourceSettingsService,
    PlaylistsService,
    SettingsStore,
} from '@iptvnator/services';
import { EpgRuntimeBridgeService } from './epg-runtime-bridge.service';
import { EpgService } from './epg.service';

/** `EpgService.getChannelPrograms`, whose own spec is at its line limit. */
describe('the open channel programmes', () => {
    let service: EpgService;
    let snackBar: { open: jest.Mock };
    let titles: string[];
    let awaited: boolean;
    /** The guide's answers, given by hand: `asked[n]` is the nth request. */
    let asked: {
        channelId: string;
        answer: (...titles: string[]) => Promise<void>;
        fail: () => Promise<void>;
    }[];

    const settled = () => new Promise<void>((resolve) => setTimeout(resolve));
    const shown = () => ({ titles, awaited });

    beforeEach(() => {
        asked = [];
        snackBar = { open: jest.fn().mockResolvedValue(null) };
        const getChannelPrograms = (channelId: string) =>
            new Promise((resolve, reject) => {
                asked.push({
                    channelId,
                    answer: (...said) => {
                        resolve(
                            said.map((title, hour) => ({
                                channel: channelId,
                                start: `2026-05-23T1${hour}:00:00.000Z`,
                                stop: `2026-05-23T1${hour + 1}:00:00.000Z`,
                                title,
                            }))
                        );
                        return settled();
                    },
                    fail: () => {
                        reject(new Error('guide unavailable'));
                        return settled();
                    },
                });
            });
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PlaylistsService,
                    useValue: { getAllPlaylists: () => of([]) },
                },
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: {
                        getChannelPrograms,
                        supportsProgramLookup: true,
                    },
                },
                { provide: LazySnackBar, useValue: snackBar },
                {
                    provide: TranslateService,
                    useValue: { instant: (key: string) => key },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        getSettings: () => ({ epgUrl: [] }),
                        resolvedEpgOffsetMinutes: () => 0,
                    },
                },
            ],
        });
        service = TestBed.inject(EpgService);
        service.currentEpgPrograms$.subscribe((programs) => {
            titles = programs.map(({ title }) => title);
        });
        service.currentEpgProgramsAwaited$.subscribe((value) => {
            awaited = value;
        });
    });

    it("never shows the previous channel's, its late answer included", async () => {
        expect(shown()).toEqual({ titles: [], awaited: false });

        service.getChannelPrograms('one');
        expect(shown()).toEqual({ titles: [], awaited: true });
        await asked[0].answer('One now', 'One next');
        expect(shown()).toEqual({
            titles: ['One now', 'One next'],
            awaited: false,
        });

        service.getChannelPrograms('two');
        expect(shown()).toEqual({ titles: [], awaited: true });
        service.getChannelPrograms('three');
        await asked[2].answer('Three now');
        await asked[1].answer('Two now');
        expect(shown()).toEqual({ titles: ['Three now'], awaited: false });

        // Nothing to look it up by: the previous one's leave all the same.
        service.getChannelPrograms('');
        expect(shown()).toEqual({ titles: [], awaited: false });
        expect(asked).toHaveLength(3);
    });

    it('opens a channel seen before on what was said last of it, then on the word of the guide', async () => {
        service.getChannelPrograms('one');
        await asked[0].answer('One now');
        service.getChannelPrograms('silent');
        await asked[1].answer();

        service.getChannelPrograms('one');
        expect(shown()).toEqual({ titles: ['One now'], awaited: false });
        await asked[2].answer('One now', 'One added');
        expect(titles).toEqual(['One now', 'One added']);

        // Known to have none: said at once, too.
        service.getChannelPrograms('silent');
        expect(shown()).toEqual({ titles: [], awaited: false });

        // The last five, no more: « silent » is the oldest still there.
        for (const id of ['two', 'three', 'four']) {
            service.getChannelPrograms(id);
            await asked[asked.length - 1].answer(`${id} now`);
        }
        service.getChannelPrograms('silent');
        expect(shown()).toEqual({ titles: [], awaited: false });
        service.getChannelPrograms('one');
        expect(titles).toEqual(['One now', 'One added']);
        service.getChannelPrograms('five');
        await asked[asked.length - 1].answer('five now');
        service.getChannelPrograms('silent');
        expect(shown()).toEqual({ titles: [], awaited: true });
    });

    it('forgets what the guides said once they change, an answer asked before included', async () => {
        service.getChannelPrograms('one');
        service.clearCache();
        await asked[0].answer('One, old guide');
        // The channel being watched keeps it: nothing better is known.
        expect(shown()).toEqual({ titles: ['One, old guide'], awaited: false });

        service.getChannelPrograms('two');
        await asked[1].answer('Two, old guide');
        service.getChannelPrograms('one');
        expect(shown()).toEqual({ titles: [], awaited: true });
        service.clearCache();
        service.getChannelPrograms('two');
        expect(shown()).toEqual({ titles: [], awaited: true });

        const sources = TestBed.inject(EpgSourceSettingsService);
        const changeSources = () => {
            sources.revision.update((revision) => revision + 1);
            sources.changed$.next();
        };
        changeSources();
        expect(shown()).toEqual({ titles: [], awaited: false });
        await asked[3].answer('Two, removed guide');
        expect(shown()).toEqual({ titles: [], awaited: false });

        // What a removed guide had said leaves the screen as well.
        service.getChannelPrograms('two');
        await asked[4].answer('Two, other guide');
        expect(titles).toEqual(['Two, other guide']);
        changeSources();
        expect(shown()).toEqual({ titles: [], awaited: false });
    });

    it('takes nothing away when the guide cannot be read', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        service.getChannelPrograms('one');
        await asked[0].answer('One now');

        service.getChannelPrograms('one');
        await asked[1].fail();
        expect(shown()).toEqual({ titles: ['One now'], awaited: false });
        expect(snackBar.open).toHaveBeenCalledTimes(1);

        service.getChannelPrograms('two');
        await asked[2].fail();
        expect(shown()).toEqual({ titles: [], awaited: false });
        // A failure is not an answer: the next opening waits again.
        service.getChannelPrograms('one');
        service.getChannelPrograms('two');
        expect(shown()).toEqual({ titles: [], awaited: true });
    });
});
