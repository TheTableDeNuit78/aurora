import { Injector, runInInjectionContext, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { StreamProbeService, StreamRefusalService } from '@iptvnator/services';
import type {
    ResolvedPortalPlayback,
    VodSourceProbeResult,
} from '@iptvnator/shared/interfaces';
import { AccountFullCheckService } from './account-full/account-full-check.service';
import {
    failedTitleAddress,
    injectTitleFailureCheck,
    providerSendsNothing,
} from './xtream-failed-title-check';

// C425 B (Hugo, 9 Dec 2026 at 02:10: « tu mas dis brothers pour une case ,
// j'ai pris 2 screens le film ne marche pas »), and 3R-ENLEVER-NE-REPONDENT-PAS
// (18 Dec 2026 at 23:19: « tous les trucs en lien avec masquer ceux qui ne
// répondent pas […] c'est chiant si ça fouille en arrière-plan »): the player
// still says whose fault it is, and nothing else is asked, kept or marked.

const FILM = 'http://panel.test/movie/u/p/7.mkv';
const EPISODE = 'http://panel.test/series/u/p/501.mkv';

const film = (
    over: Partial<ResolvedPortalPlayback> = {},
    info: Partial<NonNullable<ResolvedPortalPlayback['contentInfo']>> = {}
): ResolvedPortalPlayback => ({
    streamUrl: FILM,
    title: 'Brothers',
    ...over,
    contentInfo: {
        playlistId: 'p1',
        contentXtreamId: 7,
        contentType: 'vod',
        ...info,
    },
});

const episode = (): ResolvedPortalPlayback =>
    film(
        { streamUrl: EPISODE },
        { contentXtreamId: 501, contentType: 'episode', seriesXtreamId: 40 }
    );

/** The episode, its file read from another copy of the series. */
const episodeFrom = (playlistId: string): ResolvedPortalPlayback => ({
    ...episode(),
    readFrom: {
        playlistId,
        contentXtreamId: 900,
        contentType: 'episode',
        seriesXtreamId: 90,
    },
});

const NOTHING: VodSourceProbeResult = {
    status: 'ok',
    httpStatus: 200,
    emptyBody: true,
};
const BYTES: VodSourceProbeResult = {
    status: 'ok',
    httpStatus: 206,
    emptyBody: false,
};

/** What its account answers, once asked (`afterRefusal`). */
interface Said {
    readonly userInfo: unknown;
    readonly full: boolean;
}
const MUTE: Said = { userInfo: null, full: false };

const flush = async () => {
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
};

describe('The address a failed playback names', () => {
    it('is the film’s or the episode’s on the account shown', () => {
        expect(failedTitleAddress(film(), 'p1')).toBe(FILM);
        expect(failedTitleAddress(episode(), 'p1')).toBe(EPISODE);
        expect(failedTitleAddress(episodeFrom('p1'), 'p1')).toBe(EPISODE);
    });

    it('is none for a channel, another account, or a playback without its title', () => {
        expect(failedTitleAddress(film({ isLive: true }), 'p1')).toBeNull();
        expect(failedTitleAddress(film(), 'p2')).toBeNull();
        // The account shown says nothing of the file of another one.
        expect(failedTitleAddress(episodeFrom('p2'), 'p1')).toBeNull();
        expect(failedTitleAddress(film(), undefined)).toBeNull();
        expect(failedTitleAddress(film({ streamUrl: '' }), 'p1')).toBeNull();
        // Idea 130: a downloaded file says nothing of the provider.
        expect(
            failedTitleAddress(film({ localFile: 'C:/Films/7.mkv' }), 'p1')
        ).toBeNull();
        expect(
            failedTitleAddress({ streamUrl: FILM, title: 'x' }, 'p1')
        ).toBeNull();
        expect(failedTitleAddress(null, 'p1')).toBeNull();
    });
});

describe('What an answer says of a title', () => {
    it('nothing sent: an empty 2xx, a 404 or a 410 — and nothing else', () => {
        expect(providerSendsNothing(NOTHING)).toBe(true);
        expect(providerSendsNothing({ status: 'fail', httpStatus: 404 })).toBe(
            true
        );
        expect(providerSendsNothing({ status: 'fail', httpStatus: 410 })).toBe(
            true
        );
        expect(providerSendsNothing(BYTES)).toBe(false);
        for (const httpStatus of [403, 407, 503])
            expect(
                providerSendsNothing({ status: 'fail', httpStatus })
            ).toBeNull();
        expect(providerSendsNothing({ status: 'unknown' })).toBeNull();
        expect(
            providerSendsNothing({ status: 'ok', httpStatus: 200 })
        ).toBeNull();
    });
});

describe('A page tells the provider’s silence after a failure, and asks nothing before', () => {
    function setup(start: ResolvedPortalPlayback | null = film()) {
        const playback = signal<ResolvedPortalPlayback | null>(start);
        const currentPlaylist = signal<{
            id: string;
            userAgent?: string;
            referrer?: string;
            origin?: string;
        } | null>({
            id: 'p1',
            userAgent: 'UA',
            referrer: 'http://ref.test',
            origin: 'http://origin.test',
        });
        const answers: Promise<VodSourceProbeResult>[] = [];
        const afterRefusal = jest.fn((): Promise<Said> =>
            Promise.resolve(MUTE)
        );
        const probeOnDemand = jest.fn(
            () =>
                answers.shift() ??
                Promise.resolve<VodSourceProbeResult>({ status: 'unknown' })
        );
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamStore, useValue: { currentPlaylist } },
                { provide: StreamProbeService, useValue: { probeOnDemand } },
                {
                    provide: AccountFullCheckService,
                    useValue: { afterRefusal },
                },
            ],
        });
        const page = runInInjectionContext(TestBed.inject(Injector), () =>
            injectTitleFailureCheck(playback)
        );
        const failed = async (answer?: VodSourceProbeResult) => {
            if (answer) answers.push(Promise.resolve(answer));
            page.failed();
            await flush();
        };
        return {
            page,
            playback,
            probeOnDemand,
            currentPlaylist,
            answers,
            failed,
            afterRefusal,
        };
    }

    beforeEach(() => localStorage.clear());
    afterEach(() => TestBed.resetTestingModule());

    it('asks nothing when the page opens, nor while its film plays', () => {
        const { page, probeOnDemand } = setup();
        expect(page.providerSilent()).toBe(false);
        page.playing({ currentTime: 0 });
        page.playing({ currentTime: 0.25 });
        expect(probeOnDemand).not.toHaveBeenCalled();
    });

    it('a failure asks the first bytes once, with the account’s headers, and says the silence', async () => {
        const { page, probeOnDemand, failed } = setup();
        await failed(NOTHING);
        expect(probeOnDemand).toHaveBeenCalledTimes(1);
        expect(probeOnDemand).toHaveBeenCalledWith(
            FILM,
            'GET',
            {
                userAgent: 'UA',
                referer: 'http://ref.test',
                origin: 'http://origin.test',
            },
            { detectEmptyBody: true }
        );
        expect(page.providerSilent()).toBe(true);
        // The page's alone: nothing is kept for later, no card is marked.
        expect(localStorage.length).toBe(0);
    });

    it('says the silence of an episode too', async () => {
        const { page, probeOnDemand, failed } = setup(episode());
        await failed(NOTHING);
        expect(probeOnDemand).toHaveBeenCalledWith(
            EPISODE,
            'GET',
            expect.anything(),
            { detectEmptyBody: true }
        );
        expect(page.providerSilent()).toBe(true);
    });

    it('a refusal, an answer with bytes or no answer is not the provider’s silence, and is asked once only', async () => {
        for (const answer of [
            { status: 'fail', httpStatus: 407 },
            BYTES,
            { status: 'unknown' },
        ] as const) {
            const { page, probeOnDemand, failed } = setup();
            await failed(answer);
            expect(page.providerSilent()).toBe(false);
            expect(probeOnDemand).toHaveBeenCalledTimes(1);
            TestBed.resetTestingModule();
        }
    });

    it('says nothing of another film the same page plays next', async () => {
        const { page, playback, failed } = setup();
        await failed(NOTHING);
        playback.set(film({ streamUrl: 'http://panel.test/movie/u/p/8.mkv' }));
        expect(page.providerSilent()).toBe(false);
        playback.set(null);
        expect(page.providerSilent()).toBe(false);
    });

    it('a failure without an account shown, or of a channel, asks nothing', async () => {
        const { playback, probeOnDemand, currentPlaylist, failed } = setup();
        playback.set(film({ isLive: true }));
        await failed();
        playback.set(film());
        currentPlaylist.set(null);
        await failed();
        expect(probeOnDemand).not.toHaveBeenCalled();
    });

    it('a first time report alone is no frame (the resume point’s seek): the failure still asks', async () => {
        const { page, probeOnDemand, failed } = setup();
        page.playing({ currentTime: 1800 });
        page.playing({ currentTime: 1800 });
        await failed();
        expect(probeOnDemand).toHaveBeenCalledTimes(1);
    });

    it('a failure after frames of the same playback is not the provider’s: nothing asked', async () => {
        const { page, probeOnDemand, failed } = setup();
        page.playing({ currentTime: 0 });
        page.playing({ currentTime: 0.25 });
        await failed();
        expect(probeOnDemand).not.toHaveBeenCalled();
    });

    it('« Réessayer » that fails before its frames asks again; bytes this time take the message away', async () => {
        const { page, playback, probeOnDemand, failed } = setup();
        await failed(NOTHING);
        playback.set(film());
        await failed(BYTES);
        expect(probeOnDemand).toHaveBeenCalledTimes(2);
        expect(page.providerSilent()).toBe(false);
    });

    it('frames take the message away, and a late answer never brings it back', async () => {
        const { page, playback, answers } = setup();
        let tell: (answer: VodSourceProbeResult) => void = () => undefined;
        answers.push(new Promise((resolve) => (tell = resolve)));
        page.failed();
        // « Réessayer » plays before the provider answered the failure's ask.
        playback.set(film());
        page.playing({ currentTime: 0 });
        page.playing({ currentTime: 0.25 });
        tell(NOTHING);
        await Promise.resolve();
        await Promise.resolve();
        expect(page.providerSilent()).toBe(false);
    });

    it('frames of a title said silent take its message away', async () => {
        const { page, playback, failed } = setup();
        await failed(NOTHING);
        playback.set(film());
        page.playing({ currentTime: 0 });
        expect(page.providerSilent()).toBe(true);
        page.playing({ currentTime: 0.25 });
        expect(page.providerSilent()).toBe(false);
    });

    // The mobile app, 4.29: a refusal that stays is explained by its account,
    // one read that takes no place, in the place of « Rien reçu ».
    describe('a refusal, and what its account says of it (4.29)', () => {
        const ACTIVE = { auth: 1, status: 'Active', exp_date: null };
        const app = globalThis as { AuroraPhone?: unknown };
        /** The phone app, on 4G (paid by the gigabyte) or on Wi-Fi. */
        const goOn = (network: '4G' | 'Wi-Fi', state = 'internet') => {
            app.AuroraPhone = {
                tell: jest.fn(),
                network: { state, counted: network === '4G' },
            };
        };
        const title = (id: number) =>
            film(
                { streamUrl: `http://panel.test/movie/u/p/${id}.mkv` },
                { contentXtreamId: id }
            );

        /** The app as it opens, its account in order and with a free place. */
        function openApp() {
            TestBed.resetTestingModule();
            const opened = setup(null);
            const { page, playback, failed, afterRefusal } = opened;
            afterRefusal.mockResolvedValue({ userInfo: ACTIVE, full: false });
            const refusals = TestBed.inject(StreamRefusalService);
            const said = (id: number) =>
                refusals.reasonOf(title(id).streamUrl) ??
                (page.providerSilent() ? 'silent' : null);
            return {
                ...opened,
                said,
                play(id: number): void {
                    playback.set(title(id));
                    page.playing({ currentTime: 0 });
                    page.playing({ currentTime: 0.25 });
                },
                async refuse(id: number, httpStatus = 404) {
                    playback.set(title(id));
                    await failed({ status: 'fail', httpStatus });
                    return said(id);
                },
            };
        }

        afterEach(() => delete app.AuroraPhone);

        it.each([
            ['expired', { ...ACTIVE, status: 'Expired' }, true],
            ['closed', { ...ACTIVE, status: 'Banned' }, false],
        ])(
            '%s: said of a 404 and of a 407, until a title plays',
            async (reason, userInfo, full) => {
                const { afterRefusal, refuse, play, said } = openApp();
                afterRefusal.mockResolvedValue({ userInfo, full });
                expect(await refuse(7)).toBe(reason);
                expect(await refuse(8, 407)).toBe(reason);
                expect(afterRefusal).toHaveBeenCalledTimes(2);
                play(8);
                expect(said(8)).toBeNull();
            }
        );

        it('says of a 407 that somebody fills the account, never of a 404, the title’s own', async () => {
            const { afterRefusal, refuse } = openApp();
            afterRefusal.mockResolvedValue({ userInfo: ACTIVE, full: true });
            expect(await refuse(7, 407)).toBe('full');
            expect(await refuse(8)).toBe('silent');
        });

        it('leaves « Rien reçu » when the account explains nothing, and asks nothing of a server error', async () => {
            const { afterRefusal, refuse } = openApp();
            expect(await refuse(7)).toBe('silent');
            afterRefusal.mockResolvedValue(MUTE);
            expect(await refuse(8)).toBe('silent');
            afterRefusal.mockRejectedValue(new Error('nobody to ask'));
            expect(await refuse(9)).toBe('silent');
            afterRefusal.mockClear();
            // Nor of what is no refusal: too slow, a wrong range, too often.
            for (const status of [408, 416, 429, 503])
                expect(await refuse(10, status)).toBeNull();
            expect(afterRefusal).not.toHaveBeenCalled();
        });

        it('blames 4G alone, once it reaches the Internet, until a title plays there', async () => {
            const { refuse, play } = openApp();
            const both = async () => [await refuse(7), await refuse(8)];
            goOn('Wi-Fi');
            play(7);
            expect(await both()).toEqual(['silent', 'silent']);
            goOn('4G', 'unproven');
            expect(await both()).toEqual(['silent', 'silent']);
            goOn('4G');
            // Not at the first, even one that played on Wi-Fi: it may be dead.
            expect(await both()).toEqual(['silent', 'network']);
            play(9);
            expect(await both()).toEqual(['silent', 'silent']);
        });

        it('never blames 4G while his own last film is still counted, nor for a 407', async () => {
            const { afterRefusal, refuse, play } = openApp();
            goOn('Wi-Fi');
            play(7);
            goOn('4G');
            const held = { ...ACTIVE, active_cons: '1', max_connections: '1' };
            afterRefusal.mockResolvedValue({ userInfo: held, full: false });
            expect(await refuse(7)).toBe('silent');
            expect(await refuse(8)).toBe('silent');
            afterRefusal.mockResolvedValue({ userInfo: ACTIVE, full: false });
            expect(await refuse(5, 407)).toBeNull();
            expect(await refuse(6, 407)).toBeNull();
        });

        it('blames 4G at the second title it refuses, never at the first', async () => {
            goOn('4G');
            const never = openApp();
            // Nothing of this account ever played here on Wi-Fi.
            expect(await never.refuse(5)).toBe('silent');
            expect(await never.refuse(6)).toBe('silent');

            goOn('Wi-Fi');
            openApp().play(9);
            goOn('4G');
            const { refuse, play } = openApp();
            expect(await refuse(7)).toBe('silent');
            // « Réessayer » asks for the same one.
            expect(await refuse(7)).toBe('silent');
            // Back home, a film plays: that refusal is another day's.
            goOn('Wi-Fi');
            play(9);
            goOn('4G');
            expect(await refuse(8)).toBe('silent');
            expect(await refuse(7)).toBe('network');
            // Neither the address nor its password is kept.
            expect(JSON.stringify({ ...localStorage })).not.toContain('panel');
        });

        it('says nothing when the account answers after « Réessayer » played', async () => {
            const { afterRefusal, refuse, play, said } = openApp();
            let answer: (account: Said) => void = () => undefined;
            afterRefusal.mockReturnValue(
                new Promise((resolve) => (answer = resolve))
            );
            expect(await refuse(7, 407)).toBeNull();
            play(7);
            answer({ userInfo: ACTIVE, full: true });
            await flush();
            expect(said(7)).toBeNull();
        });
    });
});
