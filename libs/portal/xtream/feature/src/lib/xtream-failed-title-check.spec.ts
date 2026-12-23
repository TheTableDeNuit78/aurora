import { Injector, runInInjectionContext, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { StreamProbeService } from '@iptvnator/services';
import type {
    ResolvedPortalPlayback,
    VodSourceProbeResult,
} from '@iptvnator/shared/interfaces';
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

describe('The address a failed playback names', () => {
    it('is the film’s or the episode’s on the account shown', () => {
        expect(failedTitleAddress(film(), 'p1')).toBe(FILM);
        expect(failedTitleAddress(episode(), 'p1')).toBe(EPISODE);
    });

    it('is none for a channel, another account, or a playback without its title', () => {
        expect(failedTitleAddress(film({ isLive: true }), 'p1')).toBeNull();
        expect(failedTitleAddress(film(), 'p2')).toBeNull();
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
        const probeOnDemand = jest.fn(
            () =>
                answers.shift() ??
                Promise.resolve<VodSourceProbeResult>({ status: 'unknown' })
        );
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamStore, useValue: { currentPlaylist } },
                { provide: StreamProbeService, useValue: { probeOnDemand } },
            ],
        });
        const page = runInInjectionContext(TestBed.inject(Injector), () =>
            injectTitleFailureCheck(playback)
        );
        const failed = async (answer?: VodSourceProbeResult) => {
            if (answer) answers.push(Promise.resolve(answer));
            page.failed();
            await Promise.resolve();
            await Promise.resolve();
        };
        return {
            page,
            playback,
            probeOnDemand,
            currentPlaylist,
            answers,
            failed,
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
});
