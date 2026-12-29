import { Component, input, output, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Store } from '@ngrx/store';
import { BehaviorSubject, Observable, of, Subject } from 'rxjs';
import { EpgService } from '@iptvnator/epg/data-access';
import { FavoritesActions } from '@iptvnator/m3u-state';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    LiveTilesPageComponent,
    TILE_PASSING_GAP_MS,
} from '@iptvnator/portal/shared/ui';
import {
    EpgPreferencesService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { Channel, EpgProgram } from '@iptvnator/shared/interfaces';
import { M3uLiveTilesComponent } from './m3u-live-tiles.component';

/** Direct's page, which draws the tiles: its own spec covers it. */
@Component({ selector: 'app-live-tiles-page', template: '' })
class StubLiveTilesPageComponent {
    readonly channels = input<readonly Channel[]>([]);
    readonly rows = input<readonly Channel[]>([]);
    readonly tileOf = input<(row: Channel) => Record<string, unknown>>();
    readonly searchTerm = input('');
    readonly searchField = input(true);
    readonly loading = input(false);
    readonly guideCount = input<number | null>(null);
    readonly favorites = input(0);
    readonly favoriteIds = input<ReadonlySet<string> | null>(null);
    readonly tilePrograms = input<ReadonlyMap<
        string,
        { program: EpgProgram; progress: number }
    > | null>(null);
    readonly refreshHint = input('');
    readonly categoriesCommand = input<unknown>(undefined);
    readonly sortMode = input('server');
    readonly sortModeChange = output<string>();
    readonly columnless = input(false);
    readonly panelsHidden = input(false);
    readonly channelActivated = output<Channel>();
    readonly favoriteToggled = output<Channel>();
    readonly visibleRowsChange = output<readonly Channel[]>();
    readonly rowsPassing = input<(rows: readonly Channel[]) => void>();
}

function channel(name: string, extra: Partial<Channel> = {}): Channel {
    const url = `http://liste.test/${name}.ts`;
    return {
        id: url,
        name,
        url,
        group: { title: 'FR | TV' },
        tvg: { id: '', name: '', url: '', logo: '', rec: '' },
        ...extra,
    } as Channel;
}

const tf1 = channel('TF1', {
    tvg: { id: 'tf1.fr', name: '', url: '', logo: '', rec: '' },
});
const arte = channel('Arte', {
    tvg: { id: '', name: '', url: '', logo: 'http://logo.test/arte', rec: '' },
});
const ard = channel('ARD', { group: { title: 'DE | TV' } });

describe('M3uLiveTilesComponent', () => {
    let fixture: ComponentFixture<M3uLiveTilesComponent>;
    const favorites = signal<string[]>([]);
    const french = signal(true);
    const guides = signal<string[]>([]);
    const offset = signal(0);
    const available = new BehaviorSubject(false);
    const playlist = signal<{ _id: string; epgUrls?: string[] }>({ _id: '' });
    const now = Date.parse('2026-12-19T12:00:00Z');
    const program = {
        title: 'Le journal',
        start: '2026-12-19T11:45:00Z',
        stop: '2026-12-19T12:45:00Z',
    } as unknown as EpgProgram;
    const epg = {
        epgAvailable$: available.asObservable(),
        getCurrentProgramsForChannels: jest.fn(
            (_keys: string[]): Observable<Map<string, EpgProgram | null>> =>
                of(new Map([['tf1.fr', program]]))
        ),
        getChannelMetadataForChannels: jest.fn(() =>
            of(new Map([['tf1.fr', { iconUrl: 'http://logo.test/tf1' }]]))
        ),
        lastChannelLogos: jest.fn(),
        lastProgramsForChannels: jest.fn(),
    };
    const dispatch = jest.fn();

    const page = (): StubLiveTilesPageComponent =>
        fixture.debugElement.query(By.directive(StubLiveTilesPageComponent))
            .componentInstance;
    const names = (rows: readonly Channel[]) => rows.map((row) => row.name);

    beforeEach(() => {
        jest.useFakeTimers({ now });
        localStorage.clear();
        favorites.set([]);
        french.set(true);
        guides.set([]);
        offset.set(0);
        available.next(false);
        jest.clearAllMocks();
        epg.getCurrentProgramsForChannels.mockImplementation(() =>
            of(new Map([['tf1.fr', program]]))
        );
        epg.lastProgramsForChannels.mockReturnValue(new Map());
        epg.lastChannelLogos.mockReturnValue(new Map());
        playlist.set({ _id: 'liste' });
        TestBed.configureTestingModule({
            imports: [M3uLiveTilesComponent],
            providers: [
                {
                    provide: Store,
                    useValue: { dispatch, selectSignal: () => favorites },
                },
                { provide: EpgService, useValue: epg },
                {
                    provide: EpgPreferencesService,
                    useValue: { enabled: () => true },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsEpg: true },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        showFrenchContentOnly: french,
                        epgUrl: guides,
                        resolvedEpgOffsetMinutes: offset,
                    },
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: { activePlaylist: playlist },
                },
            ],
        }).overrideComponent(M3uLiveTilesComponent, {
            remove: { imports: [LiveTilesPageComponent] },
            add: { imports: [StubLiveTilesPageComponent] },
        });
        fixture = TestBed.createComponent(M3uLiveTilesComponent);
        fixture.componentRef.setInput('channels', [tf1, arte, ard]);
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
        jest.useRealTimers();
    });

    it('shows the list’s channels: no other language while they are hidden', () => {
        expect(names(page().rows())).toEqual(['TF1', 'Arte']);
        expect(names(page().channels())).toEqual(['TF1', 'Arte']);

        french.set(false);
        fixture.detectChanges();
        expect(names(page().rows())).toEqual(['TF1', 'Arte', 'ARD']);
    });

    it('follows the bar’s search, accents and capitals aside, and the list’s sort', () => {
        page().sortModeChange.emit('name-asc');
        fixture.detectChanges();
        expect(names(page().rows())).toEqual(['Arte', 'TF1']);
        expect(page().sortMode()).toBe('name-asc');
        // The list reads the same choice, now and at the next start.
        expect(localStorage.getItem('m3u-all-channels-sort-mode')).toBe(
            'name-asc'
        );

        // 5-M3U-CHAQUE-LETTRE-F8: the tiles follow each letter, so a letter
        // filters the sorted channels and never sorts them again.
        fixture.componentRef.setInput('searchTerm', 't');
        const sort = jest.spyOn(Array.prototype, 'sort');
        const found = names(fixture.componentInstance.rows());
        const sorts = sort.mock.calls.length;
        sort.mockRestore();
        expect(found).toEqual(['Arte', 'TF1']);
        expect(sorts).toBe(0);

        fixture.componentRef.setInput('searchTerm', ' ÂRT ');
        fixture.detectChanges();
        expect(names(page().rows())).toEqual(['Arte']);
        // The header still counts the whole list.
        expect(page().channels()).toHaveLength(2);
        expect(page().searchField()).toBe(false);
    });

    // The lock of the cause (5-DIRECT-F5): each letter typed read and folded
    // the name of every channel again, then sorted what it had found.
    it('reads each channel once, however many letters are typed', () => {
        let reads = 0;
        const counted = (name: string): Channel =>
            Object.defineProperty(channel(name), 'name', {
                get: () => {
                    reads += 1;
                    return name;
                },
            });
        fixture.componentInstance.sort().set('name-asc');
        fixture.componentRef.setInput('channels', [
            counted('TF1'),
            counted('Téva'),
            counted('Arte'),
        ]);
        const type = (term: string) => {
            fixture.componentRef.setInput('searchTerm', term);
            return fixture.componentInstance.rows().map((row) => row.id);
        };
        const ids = (...found: string[]) =>
            found.map((name) => channel(name).id);

        expect(type('t')).toEqual(ids('Arte', 'Téva', 'TF1'));
        const afterFirstLetter = reads;
        expect(afterFirstLetter).toBeGreaterThan(0);

        expect(type('te')).toEqual(ids('Arte', 'Téva'));
        expect(type('tev')).toEqual(ids('Téva'));
        expect(reads).toBe(afterFirstLetter);
    });

    it('counts the favourites the list has, and keeps or drops one', () => {
        favorites.set([arte.url, 'http://liste.test/partie.ts']);
        fixture.detectChanges();
        expect(page().favorites()).toBe(1);
        expect(page().favoriteIds()?.has(arte.url)).toBe(true);
        expect(page().tileOf()?.(arte)['xtream_id']).toBe(arte.url);

        page().favoriteToggled.emit(tf1);
        expect(dispatch).toHaveBeenCalledWith(
            FavoritesActions.updateFavorites({ channel: tf1 })
        );
    });

    it('asks no guide, and counts none, when there is none to read', () => {
        page().visibleRowsChange.emit([tf1, arte]);
        fixture.detectChanges();
        expect(page().guideCount()).toBeNull();
        expect(page().tilePrograms()).toBeNull();
        expect(epg.getCurrentProgramsForChannels).not.toHaveBeenCalled();
    });

    it('gives the tiles on screen their programme, its progress and the guide’s logo', () => {
        guides.set(['http://guide.test/xmltv']);
        fixture.detectChanges();
        expect(page().guideCount()).toBe(1);
        const before = page().tileOf();

        page().visibleRowsChange.emit([tf1, arte]);
        fixture.detectChanges();
        expect(epg.getCurrentProgramsForChannels).toHaveBeenLastCalledWith(
            expect.arrayContaining(['tf1.fr']),
            undefined
        );
        expect(page().tilePrograms()?.get(tf1.url)).toEqual({
            program,
            progress: 25,
        });
        expect(page().tilePrograms()?.has(arte.url)).toBe(false);
        expect(page().tileOf()?.(tf1)['stream_icon']).toBe(
            'http://logo.test/tf1'
        );
        // The playlist's own logo first.
        expect(page().tileOf()?.(arte)['stream_icon']).toBe(
            'http://logo.test/arte'
        );
        expect(page().tileOf()).not.toBe(before);

        // A minute later: asked again, the same logos redraw nothing.
        const known = page().tileOf();
        epg.getCurrentProgramsForChannels.mockClear();
        jest.advanceTimersByTime(60_000);
        fixture.detectChanges();
        expect(epg.getCurrentProgramsForChannels).toHaveBeenCalledTimes(1);
        expect(page().tileOf()).toBe(known);
    });

    // The lock of 5-DIRECT-M3U-REVENU-EMISSIONS-DES-LA-1RE-IMAGE-F4: the page
    // opened again came without a programme, then filled.
    it('opens on what the guide said last, its answer having the last word', () => {
        const answer = new Subject<Map<string, EpgProgram | null>>();
        epg.getCurrentProgramsForChannels.mockReturnValue(answer);
        epg.lastProgramsForChannels.mockReturnValue(
            new Map([['tf1.fr', { ...program, title: 'Dit avant' }]])
        );
        const shown = () => {
            fixture.detectChanges();
            const tile = page().tilePrograms()?.get(tf1.url);
            return tile && [tile.program.title, tile.progress];
        };
        guides.set(['http://guide.test/xmltv']);
        fixture.detectChanges();

        page().visibleRowsChange.emit([tf1, arte]);
        expect(shown()).toEqual(['Dit avant', 25]);
        expect(epg.lastProgramsForChannels).toHaveBeenLastCalledWith(
            expect.arrayContaining(['tf1.fr']),
            undefined
        );
        answer.next(new Map([['tf1.fr', program]]));
        expect(shown()).toEqual(['Le journal', 25]);
        answer.next(new Map([['tf1.fr', null]]));
        expect(shown()).toBeUndefined();
    });

    // The lock of 5-DIRECT-M3U-REVENU-LOGOS-DU-GUIDE-F4: the page opened again
    // came with the channels' letters, then took the guide's logos.
    it('opens with the logos its guides gave last, their answer having the last word', () => {
        epg.lastChannelLogos.mockImplementation(
            (scope?: { sourceUrls: string[] }) =>
                new Map([['tf1.fr', scope ? 'own.png' : 'last.png']])
        );
        const logo = () => {
            fixture.detectChanges();
            return page().tileOf()?.(tf1)['stream_icon'];
        };
        // No guide to read: nothing of it is shown.
        expect(logo()).toBe('');

        // Before any tile is known to be on screen.
        guides.set(['http://guide.test/xmltv']);
        expect(logo()).toBe('last.png');
        // The playlist's own guide, known after its channels.
        playlist.set({ _id: 'liste', epgUrls: ['http://guide.test/liste'] });
        expect(logo()).toBe('own.png');
        expect(epg.lastChannelLogos).toHaveBeenLastCalledWith({
            sourceUrls: ['http://guide.test/liste'],
        });

        page().visibleRowsChange.emit([tf1]);
        expect(logo()).toBe('http://logo.test/tf1');
        // The next tiles' answer does not bring the old one back.
        epg.getChannelMetadataForChannels.mockReturnValueOnce(of(new Map()));
        page().visibleRowsChange.emit([arte, tf1]);
        expect(logo()).toBe('http://logo.test/tf1');
    });

    // The lock of 5-M3U-TUILES-PROGRAMME-300-MS-F2: a tile a scroll passed over
    // never had its programme, it waited for the grid to stand still.
    it('gives the tiles a scroll passes over their programme, one read at a time', () => {
        const names = ['A', 'B', 'C', 'D', 'E'];
        const [a, b, c, d, e] = names.map((name) =>
            channel(name, {
                tvg: { id: name, name: '', url: '', logo: '', rec: '' },
            })
        );
        const reads: string[][] = [];
        const answers: Subject<Map<string, EpgProgram | null>>[] = [];
        epg.getCurrentProgramsForChannels.mockImplementation((keys) => {
            reads.push(keys);
            const answer = new Subject<Map<string, EpgProgram | null>>();
            answers.push(answer);
            return answer;
        });
        const pass = (...tiles: Channel[]) => {
            page().rowsPassing()?.(tiles);
            fixture.detectChanges();
        };
        const answer = () => {
            const keys = reads.at(-1) ?? [];
            answers.at(-1)?.next(new Map(keys.map((key) => [key, program])));
            fixture.detectChanges();
        };
        const shown = () =>
            names.filter((name) =>
                page().tilePrograms()?.has(`http://liste.test/${name}.ts`)
            );
        guides.set(['http://guide.test/xmltv']);
        fixture.componentRef.setInput('channels', [a, b, c, d, e]);
        fixture.detectChanges();
        page().visibleRowsChange.emit([a]);
        fixture.detectChanges();
        answer();
        epg.getChannelMetadataForChannels.mockClear();

        // Nothing waited for; the tiles already there keep theirs meanwhile.
        pass(a, b);
        expect(reads).toEqual([['A'], ['A', 'B']]);
        expect(shown()).toEqual(['A']);
        // The scroll goes on: that read is not thrown away for the next rows.
        pass(b, c);
        pass(c, d);
        expect(reads).toHaveLength(2);
        answer();
        expect(shown()).toEqual(['A', 'B']);
        // Then the tiles now on screen, once the grid has had time to draw.
        jest.advanceTimersByTime(TILE_PASSING_GAP_MS - 1);
        fixture.detectChanges();
        expect(reads).toHaveLength(2);
        jest.advanceTimersByTime(1);
        fixture.detectChanges();
        expect(reads.at(-1)).toEqual(['C', 'D']);
        expect(shown()).toEqual(['A', 'B']);

        // The grid stands still before that answer: its tiles win, the ones
        // still waiting are dropped, and the logos are asked for at last.
        pass(d);
        expect(epg.getChannelMetadataForChannels).not.toHaveBeenCalled();
        page().visibleRowsChange.emit([e]);
        fixture.detectChanges();
        expect(reads.at(-1)).toEqual(['E']);
        answer();
        jest.advanceTimersByTime(TILE_PASSING_GAP_MS);
        fixture.detectChanges();
        expect(shown()).toEqual(['E']);
        expect(reads).toHaveLength(4);
        expect(epg.getChannelMetadataForChannels).toHaveBeenCalledTimes(1);
        // The next scroll is heard at once.
        pass(d, e);
        expect(reads.at(-1)).toEqual(['D', 'E']);
    });

    it('asks again as soon as a guide is imported, even if one was already there', () => {
        guides.set(['http://guide.test/xmltv']);
        // Said once the sources are known at the start, before any import.
        available.next(true);
        page().visibleRowsChange.emit([tf1]);
        fixture.detectChanges();
        epg.getCurrentProgramsForChannels.mockClear();

        available.next(true);
        fixture.detectChanges();
        expect(epg.getCurrentProgramsForChannels).toHaveBeenCalledTimes(1);

        // A failed import changes no programme.
        available.next(false);
        fixture.detectChanges();
        expect(epg.getCurrentProgramsForChannels).toHaveBeenCalledTimes(1);
    });

    it('waits with the tiles’ skeletons only for the first channels', () => {
        fixture.componentRef.setInput('loading', true);
        fixture.detectChanges();
        expect(page().loading()).toBe(false);

        fixture.componentRef.setInput('channels', []);
        fixture.detectChanges();
        expect(page().loading()).toBe(true);
    });

    describe('a group of « Groupes »', () => {
        const none = channel('Sans groupe', { group: undefined });
        const show = (group: string | null): void => {
            fixture.componentRef.setInput('group', group);
            fixture.detectChanges();
        };

        beforeEach(() => {
            french.set(false);
            fixture.componentRef.setInput('channels', [tf1, arte, ard, none]);
        });

        it('shows and counts its channels alone', () => {
            show('FR | TV');
            expect(names(page().rows())).toEqual(['TF1', 'Arte']);
            expect(names(page().channels())).toEqual(['TF1', 'Arte']);

            show('');
            expect(names(page().rows())).toEqual(['Sans groupe']);

            show(null);
            expect(page().rows()).toEqual([]);
        });

        it('keeps the whole group when the search names it', () => {
            show('FR | TV');
            fixture.componentRef.setInput('searchTerm', 'fr | t');
            fixture.detectChanges();
            expect(names(page().rows())).toEqual(['TF1', 'Arte']);

            fixture.componentRef.setInput('searchTerm', 'art');
            fixture.detectChanges();
            expect(names(page().rows())).toEqual(['Arte']);
        });

        it('sorts as its own list does, « Toutes les chaînes » left as it was', () => {
            show('FR | TV');
            page().sortModeChange.emit('name-asc');
            fixture.detectChanges();
            expect(names(page().rows())).toEqual(['Arte', 'TF1']);
            expect(localStorage.getItem('m3u-groups-channel-sort-mode')).toBe(
                'name-asc'
            );
            expect(
                localStorage.getItem('m3u-all-channels-sort-mode')
            ).toBeNull();
        });

        it('waits with the skeletons until a group is known', () => {
            fixture.componentRef.setInput('loading', true);
            show(null);
            expect(page().loading()).toBe(true);

            show('FR | TV');
            expect(page().loading()).toBe(false);
        });

        it('leaves room for the way back to hidden groups', () => {
            show('FR | TV');
            expect(page().panelsHidden()).toBe(false);
            fixture.componentRef.setInput('besideRestore', true);
            fixture.detectChanges();
            expect(page().panelsHidden()).toBe(true);
        });
    });

    it('hands the chosen channel to the page, which plays it', () => {
        const played: Channel[] = [];
        fixture.componentInstance.channelActivated.subscribe((chosen) =>
            played.push(chosen)
        );
        page().channelActivated.emit(arte);
        expect(played).toEqual([arte]);
        expect(page().columnless()).toBe(true);
        expect(page().categoriesCommand()).toBeNull();
    });
});
