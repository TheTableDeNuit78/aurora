import {
    APP_BASE_HREF,
    BrowserPlatformLocation,
    PlatformLocation,
} from '@angular/common';
import {
    createEnvironmentInjector,
    EnvironmentInjector,
    runInInjectionContext,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { LazySnackBar } from '@iptvnator/services';
import {
    createPhoneAppFilmTeller,
    type PhoneAppFilm,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import type { AuroraPlayingFilm } from '@iptvnator/shared/interfaces/aurora-playing-film';
import { PlayingStreamsService } from '../web-player-view/playing-streams.service';
import { tellPcFilm } from './inline-player-pc-film';
import {
    MiniPlayerService,
    type MiniPlayerClient,
    type MiniPlayerState,
} from './mini-player.service';

const FILM: ResolvedPortalPlayback = {
    streamUrl: 'http://provider.test/movie/u/p/42.mkv',
    title: 'Le film',
    thumbnail: 'http://img.test/42.jpg',
    startTime: 640.6,
    contentInfo: { playlistId: 'a', contentXtreamId: 42, contentType: 'vod' },
};
const EPISODE: ResolvedPortalPlayback = {
    streamUrl: 'http://provider.test/series/u/p/43.mkv',
    title: 'Insecure',
    contentInfo: {
        playlistId: 'a',
        contentXtreamId: 43,
        contentType: 'episode',
        seriesXtreamId: 7,
    },
};
const SHEET = '/workspace/xtream/a/vod/1/42?q=x';
/** The installed app's page is a file: every address starts with its folder. */
const FOLDER = '/C:/Program%20Files/Aurora/web';

describe('tellPcFilm (idea 174 — « Sur ton PC », the PC’s page)', () => {
    const page = window as unknown as {
        electron?: unknown;
        __auroraTakePcFilm?: () => Promise<PhoneAppFilm | null>;
    };
    const electron = page.electron;
    const playback = signal<ResolvedPortalPlayback | null>(null);
    const heading = signal({ title: 'Le film', episodeText: '' });
    const state = signal<MiniPlayerState>('full');
    const client = signal<MiniPlayerClient | null>(null);
    /** What a phone tells its PC with what it reads. */
    const filmNow = signal<AuroraPlayingFilm | null>(null);
    let teller: ReturnType<typeof createPhoneAppFilmTeller>;
    let say: jest.Mock;
    let release: jest.Mock;
    let toast: jest.Mock;
    let tellStopsNow: jest.Mock;
    let player: EnvironmentInjector;

    const at = (positionSeconds: number) => ({
        contentXtreamId: 42,
        contentType: 'vod' as const,
        positionSeconds,
        durationSeconds: 6000,
        sessionId: 'pc-session',
        activitySessionId: 'pc-viewing',
    });
    const play = (next: ResolvedPortalPlayback | null) => {
        playback.set(next);
        TestBed.tick();
    };

    const newPlayer = () =>
        createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));

    beforeEach(() => {
        say = jest.fn().mockResolvedValue(undefined);
        release = jest.fn();
        toast = jest.fn();
        tellStopsNow = jest.fn().mockResolvedValue(undefined);
        page.electron = { hostedServerPcFilm: say };
        playback.set(null);
        filmNow.set(null);
        heading.set({ title: 'Le film', episodeText: '' });
        state.set('full');
        teller = createPhoneAppFilmTeller();
        client.set({
            close: jest.fn(() => teller.forget()),
        } as unknown as MiniPlayerClient);
        history.replaceState({ item: 'film' }, '', FOLDER + SHEET);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PlatformLocation,
                    useExisting: BrowserPlatformLocation,
                },
                { provide: APP_BASE_HREF, useValue: `${FOLDER}/` },
                {
                    provide: PlayingStreamsService,
                    useValue: { tellStopsNow, filmNow },
                },
                {
                    provide: MiniPlayerService,
                    useValue: { state, client, release },
                },
                { provide: LazySnackBar, useValue: { open: toast } },
                {
                    provide: TranslateService,
                    useValue: { instant: (key: string) => key },
                },
            ],
        });
        player = newPlayer();
    });

    afterEach(() => {
        teller.forget();
        player.destroy();
        delete page.__auroraTakePcFilm;
        page.electron = electron;
        history.replaceState(null, '', '/');
    });

    const open = () =>
        runInInjectionContext(player, () => tellPcFilm(playback, heading));

    it('says the film or the episode that plays, once each, never a channel', () => {
        open();
        play(null);
        expect(say).not.toHaveBeenCalled();
        play(FILM);
        // The same film again (a source changed): nothing new to say.
        play({ ...FILM, streamUrl: 'http://provider.test/other.mkv' });
        expect(say.mock.calls).toEqual([
            [{ title: 'Le film', image: 'http://img.test/42.jpg' }],
        ]);
        heading.set({ title: 'Insecure', episodeText: 'S01E01' });
        play(EPISODE);
        expect(say).toHaveBeenLastCalledWith({ title: 'Insecure · S01E01' });
        play({ ...FILM, isLive: true });
        expect(say).toHaveBeenLastCalledWith(null);
        expect(page.__auroraTakePcFilm).toBeUndefined();
        // The PC's own card is its phone's film, never this one.
        expect(filmNow()).toBeNull();
    });

    it('closes as its own ✕ does, and gives the film with its very last second', async () => {
        open();
        play(FILM);
        teller.tell('a', at(700));
        const mine = client() as MiniPlayerClient;
        jest.mocked(mine.close).mockImplementation(() => {
            teller.tell('a', at(701), true);
            teller.forget();
            playback.set(null);
        });
        // The film answered once the PC's server knows its place is free:
        // the page closed the player for good, then gave its stops.
        const saidByThen: unknown[] = [];
        tellStopsNow.mockImplementation(async () => {
            saidByThen.push(...say.mock.lastCall);
        });
        const taken = await page.__auroraTakePcFilm?.();
        expect(saidByThen).toEqual([null]);
        expect(taken).toEqual({
            playlistId: 'a',
            position: {
                contentXtreamId: 42,
                contentType: 'vod',
                positionSeconds: 701,
                durationSeconds: 6000,
            },
            at: expect.any(Number),
            url: SHEET,
            state: { item: 'film' },
        });
        expect(taken?.at).toBeGreaterThan(0);
        // Closed, then the small one taken away: in that order.
        expect(mine.close).toHaveBeenCalledTimes(1);
        expect(release).toHaveBeenCalledWith(mine);
        expect(toast.mock.calls[0][0]).toBe(
            'WORKSPACE.DASHBOARD.PC_FILM_TAKEN'
        );
    });

    it('not played yet: from where it was to start, what the phone knows staying newer', async () => {
        open();
        play(FILM);
        expect(await page.__auroraTakePcFilm?.()).toMatchObject({
            position: { contentXtreamId: 42, positionSeconds: 640 },
            at: 0,
            url: SHEET,
        });
    });

    it("small over another page, the next episode keeps its own sheet's address", async () => {
        open();
        play(FILM);
        state.set('mini');
        history.pushState(
            { navigationId: 9 },
            '',
            `${FOLDER}/workspace/dashboard`
        );
        play(EPISODE);
        expect(await page.__auroraTakePcFilm?.()).toMatchObject({
            position: { contentXtreamId: 43, positionSeconds: 0 },
            url: SHEET,
            state: { item: 'film' },
        });
    });

    it('the next episode, not played yet: from its own start, never where the one before was', async () => {
        open();
        play(FILM);
        teller.tell('a', at(700));
        play({ ...EPISODE, startTime: 12 });
        expect(await page.__auroraTakePcFilm?.()).toMatchObject({
            position: {
                contentXtreamId: 43,
                contentType: 'episode',
                positionSeconds: 12,
            },
            at: 0,
        });
    });

    it('a downloaded film goes on at its sheet of the catalogue; without one, it is not offered', async () => {
        history.replaceState(
            { navigationId: 3 },
            '',
            `${FOLDER}/workspace/downloads/17`
        );
        open();
        play({ ...FILM, sheetUrl: null });
        expect(say).not.toHaveBeenCalled();
        expect(page.__auroraTakePcFilm).toBeUndefined();

        play({ ...FILM, sheetUrl: '/workspace/xtreams/a/vod/1/42' });
        expect(say).toHaveBeenCalledTimes(1);
        expect(await page.__auroraTakePcFilm?.()).toMatchObject({
            position: { contentXtreamId: 42, positionSeconds: 640 },
            url: '/workspace/xtreams/a/vod/1/42',
            state: null,
        });
    });

    it('gone or its page reloaded: nothing plays; another player that took its place keeps it', () => {
        open();
        play(FILM);
        window.dispatchEvent(new Event('pagehide'));
        expect(say).toHaveBeenLastCalledWith(null);
        player.destroy();
        expect(page.__auroraTakePcFilm).toBeUndefined();

        player = newPlayer();
        open();
        TestBed.tick();
        const other = async () => null;
        page.__auroraTakePcFilm = other;
        say.mockClear();
        player.destroy();
        expect(page.__auroraTakePcFilm).toBe(other);
        expect(say).not.toHaveBeenCalled();
        player = newPlayer();
    });

    it('on a phone, the other way: said with what it reads, and let go for its PC', async () => {
        delete page.electron;
        open();
        play(FILM);
        const said = { title: 'Le film', image: 'http://img.test/42.jpg' };
        expect(filmNow()).toEqual(said);
        // The browser may bring this page back as it was, its film there.
        window.dispatchEvent(new Event('pagehide'));
        expect(filmNow()).toEqual(said);

        const mine = client() as MiniPlayerClient;
        jest.mocked(mine.close).mockImplementation(() => playback.set(null));
        // Said closed before the film goes: its report leaves first.
        tellStopsNow.mockImplementation(async () =>
            expect(filmNow()).toBeNull()
        );
        expect(await page.__auroraTakePcFilm?.()).toMatchObject({
            position: { contentXtreamId: 42, positionSeconds: 640 },
            url: SHEET,
        });
        expect(tellStopsNow).toHaveBeenCalledTimes(1);
        expect(toast.mock.calls[0][0]).toBe(
            'WORKSPACE.DASHBOARD.PHONE_FILM_TAKEN'
        );
        expect(say).not.toHaveBeenCalled();
    });

    it('says nothing on a PC whose app is older than its page', () => {
        page.electron = {};
        open();
        play(FILM);
        expect(filmNow()).toBeNull();
        expect(page.__auroraTakePcFilm).toBeUndefined();
    });
});
