import { TestBed } from '@angular/core/testing';
import type { VodSourceCandidate } from '@iptvnator/shared/interfaces';
import {
    ALT_THREE,
    ALT_TWO,
    CURRENT_A_ID,
    MOVIE_A,
    MOVIE_B,
    createDeferred,
    type DiscoveryResult,
    setupVodMultiSourceHost,
} from './vod-multi-source-host.fixtures';

/**
 * "Make this the main source" as a persisted decision.
 *
 * A pin is not decoration: it decides where Play starts and outranks every
 * other signal in failover. So what the row shows has to be what the database
 * actually holds — under every alias the movie can be looked up by.
 */
describe('VodMultiSourceHostService — pinning', () => {
    const harness = setupVodMultiSourceHost();
    const {
        discovery,
        pins,
        playbackLive,
        resolver,
        startPlayback,
        vodAutoFailover,
    } = harness;
    const loadMovie = harness.loadMovie;
    const rowFor = harness.rowFor;
    let service = harness.service;

    beforeEach(() => {
        service = harness.reset();
    });

    it('plays the pinned source instead of the route playlist', async () => {
        pins.get.mockResolvedValue({
            matchKey: 'title:the matrix:1999',
            playlistId: ALT_TWO.playlistId,
            contentId: ALT_TWO.contentId,
            portalType: 'xtream',
        });
        await loadMovie([ALT_TWO, ALT_THREE]);

        // Without this the persisted preference is only an icon: reopening the
        // movie would still start the playlist the route is on.
        await expect(service.playPinnedSource()).resolves.toBe('played');
        expect(rowFor(ALT_TWO.id)?.isActive).toBe(true);
    });

    it('asks the pinned copy of its account before « Play », nothing without a pin (5-FICHES-AUTRE-VERSION-AVANT-LE-CLIC-F4)', async () => {
        await loadMovie([ALT_TWO, ALT_THREE]);
        service.askPinnedAhead();
        expect(resolver.askAhead).not.toHaveBeenCalled();

        pins.get.mockResolvedValue({
            matchKey: 'title:blade runner:1982',
            playlistId: ALT_TWO.playlistId,
            contentId: ALT_TWO.contentId,
            portalType: 'xtream',
        });
        await loadMovie([ALT_TWO, ALT_THREE], MOVIE_B);
        service.askPinnedAhead();
        service.askAhead(ALT_THREE.id);
        service.askAhead('a source gone since');
        expect(resolver.askAhead.mock.calls.map(([copy]) => copy.id)).toEqual([
            ALT_TWO.id,
            ALT_THREE.id,
        ]);
        expect(resolver.resolve).not.toHaveBeenCalled();
        expect(startPlayback).not.toHaveBeenCalled();
    });

    it('starts the pinned copy in the app player, with no MPV/VLC argument', async () => {
        pins.get.mockResolvedValue({
            matchKey: 'title:the matrix:1999',
            playlistId: ALT_TWO.playlistId,
            contentId: ALT_TWO.contentId,
            portalType: 'xtream',
        });
        await loadMovie([ALT_TWO]);

        // MPV and VLC left the app (3R-LECTEURS-HTML5-SEUL-F5, U1): the
        // binding takes the playback and its freshness check, and nothing
        // else — a third argument would mean a forced player came back.
        await expect(service.playPinnedSource()).resolves.toBe('played');
        expect(startPlayback).toHaveBeenCalledTimes(1);
        expect(startPlayback.mock.calls[0]).toEqual([
            expect.objectContaining({
                streamUrl: expect.stringContaining(String(ALT_TWO.contentId)),
            }),
            expect.any(Function),
        ]);
        expect(startPlayback.mock.calls[0]).toHaveLength(2);
    });

    it('relaunches a pinned copy that already plays only when asked to replace it', async () => {
        pins.get.mockResolvedValue({
            matchKey: 'title:the matrix:1999',
            playlistId: ALT_TWO.playlistId,
            contentId: ALT_TWO.contentId,
            portalType: 'xtream',
        });
        await loadMovie([ALT_TWO]);
        await expect(service.playPinnedSource()).resolves.toBe('played');
        playbackLive.set(true);
        startPlayback.mockClear();

        // Plain Play has nothing to honour while the pinned copy plays...
        await expect(service.playPinnedSource()).resolves.toBe('unavailable');
        expect(startPlayback).not.toHaveBeenCalled();

        // ...but Restart means THAT copy, never the route's, so it replaces
        // the running player with it.
        await expect(
            service.playPinnedSource(undefined, { replacePlaying: true })
        ).resolves.toBe('played');
        expect(startPlayback).toHaveBeenCalledWith(
            expect.objectContaining({
                streamUrl: expect.stringContaining(String(ALT_TWO.contentId)),
            }),
            expect.any(Function)
        );
        playbackLive.set(false);
    });

    it('resumes the pinned source from the stored position', async () => {
        pins.get.mockResolvedValue({
            matchKey: 'title:the matrix:1999',
            playlistId: ALT_TWO.playlistId,
            contentId: ALT_TWO.contentId,
            portalType: 'xtream',
        });
        await loadMovie([ALT_TWO]);

        // What the route knows after loading playback positions. Nothing has
        // played yet, so no timeupdate has reported anything — and the button
        // the user is about to press says "Resume".
        service.seedResumePosition(2538);

        // No lookup is given, so "never watched" is never established:
        // zeroing here would throw away a position nobody contradicted.
        await expect(service.playPinnedSource()).resolves.toBe('played');

        expect(resolver.resolve).toHaveBeenCalledWith(
            expect.objectContaining({ id: ALT_TWO.id }),
            { startTime: 2538 }
        );
    });

    it('asks discovery to keep a copy pinned inside the current playlist', async () => {
        // The pin was set on another copy of the film in the playlist the user
        // is now opening. Excluding that playlist wholesale would leave the pin
        // pointing at a row that is not in the list, so Play would ignore it.
        pins.get.mockResolvedValue({
            matchKey: 'title:the matrix:1999',
            playlistId: MOVIE_A.playlistId,
            contentId: 4242,
            portalType: 'xtream',
        });

        await loadMovie([]);

        expect(discovery.discover).toHaveBeenCalledWith(
            expect.objectContaining({
                currentPlaylistId: MOVIE_A.playlistId,
                keepContentId: 4242,
            })
        );
    });

    it('asks for no exception when the pin is in another playlist', async () => {
        pins.get.mockResolvedValue({
            matchKey: 'title:the matrix:1999',
            playlistId: ALT_TWO.playlistId,
            contentId: ALT_TWO.contentId,
            portalType: 'xtream',
        });

        await loadMovie([ALT_TWO]);

        expect(discovery.discover).toHaveBeenCalledWith(
            expect.objectContaining({ keepContentId: null })
        );
    });

    it('resumes a pinned alternative from its OWN stored position', async () => {
        pins.get.mockResolvedValue({
            matchKey: 'title:the matrix:1999',
            playlistId: ALT_TWO.playlistId,
            contentId: ALT_TWO.contentId,
            portalType: 'xtream',
        });
        await loadMovie([ALT_TWO]);

        // What the page loaded belongs to the ROUTE's copy — a different row
        // entirely from the one the user has been watching through the pin.
        service.seedResumePosition(12);

        const resumeFor = jest.fn().mockResolvedValue(3600);
        await expect(service.playPinnedSource(resumeFor)).resolves.toBe(
            'played'
        );

        expect(resumeFor).toHaveBeenCalledWith(
            expect.objectContaining({ id: ALT_TWO.id })
        );
        expect(resolver.resolve).toHaveBeenCalledWith(
            expect.objectContaining({ id: ALT_TWO.id }),
            { startTime: 3600 }
        );
    });

    it('honours the pin again after its player is closed', async () => {
        pins.get.mockResolvedValue({
            matchKey: 'title:the matrix:1999',
            playlistId: ALT_TWO.playlistId,
            contentId: ALT_TWO.contentId,
            portalType: 'xtream',
        });
        await loadMovie([ALT_TWO]);
        await service.play(ALT_TWO.id);

        // Playing it makes its row active AND live: Play must not relaunch
        // what is already on screen.
        playbackLive.set(true);
        expect(service.pendingPinnedSourceId()).toBeNull();

        // Closing the player leaves the row selected. Reading `isActive`
        // alone here sends the next Play to the route copy and ignores the
        // stored preference until the page is reopened.
        playbackLive.set(false);
        expect(service.pendingPinnedSourceId()).toBe(ALT_TWO.id);
    });

    it('starts a pinned copy never watched, or watched through, from the beginning', async () => {
        pins.get.mockResolvedValue({
            matchKey: 'title:the matrix:1999',
            playlistId: ALT_TWO.playlistId,
            contentId: ALT_TWO.contentId,
            portalType: 'xtream',
        });
        await loadMovie([ALT_TWO]);
        // The position the PAGE loaded belongs to the route's copy.
        service.seedResumePosition(2538);

        // Both arrive here as null: the caller applies the same in-progress
        // rule the button uses. Anything else would show Play on a finished
        // copy and then start near its end.
        await expect(
            service.playPinnedSource(jest.fn().mockResolvedValue(null))
        ).resolves.toBe('played');

        // Positions are keyed by (playlist, stream). Carrying the route copy's
        // timecode into a copy the user has never opened drops them 42 minutes
        // into an unstarted film — and the first save writes it back under
        // this source's key, making the mistake permanent.
        expect(resolver.resolve).toHaveBeenCalledWith(
            expect.objectContaining({ id: ALT_TWO.id }),
            { startTime: 0 }
        );
    });

    it('lists the route’s own copy once when the pin keeps it', async () => {
        pins.get.mockResolvedValue({
            matchKey: 'title:the matrix:1999',
            playlistId: MOVIE_A.playlistId,
            contentId: MOVIE_A.contentId,
            portalType: 'xtream',
        });

        // Pinning the copy the route is on makes discovery return that very
        // row, and prepending the current source again would list one stream
        // twice — a phantom copy in the grouping and a chip that counts it.
        await loadMovie([
            {
                ...ALT_TWO,
                id: CURRENT_A_ID,
                playlistId: MOVIE_A.playlistId,
                contentId: MOVIE_A.contentId,
            },
        ]);

        expect(service.sources().map((source) => source.id)).toEqual([
            CURRENT_A_ID,
        ]);
        expect(service.hasAlternatives()).toBe(false);
    });

    it('hands the playing badge back when the route stream starts', async () => {
        await loadMovie([ALT_TWO]);
        await expect(service.play(ALT_TWO.id)).resolves.toBe(true);
        expect(rowFor(ALT_TWO.id)?.isActive).toBe(true);

        // The user closed that player and pressed Play. The route's own stream
        // is what runs now, so the picker and caption must not keep naming the
        // alternative as "Playing".
        service.markRouteSourceActive();

        expect(rowFor(CURRENT_A_ID)?.isActive).toBe(true);
        expect(rowFor(ALT_TWO.id)?.isActive).toBe(false);
    });

    it('waits for the stored pin before letting Play fall through', async () => {
        const slow = createDeferred<{
            sources: VodSourceCandidate[];
            matchKind: string;
        }>();
        discovery.discover.mockReturnValueOnce(slow.promise);
        pins.get.mockResolvedValue({
            matchKey: 'title:the matrix:1999',
            playlistId: ALT_TWO.playlistId,
            contentId: ALT_TWO.contentId,
            portalType: 'xtream',
        });

        const loading = service.load(MOVIE_A);

        // Play pressed while the lookup is still out. Answering "nothing is
        // pinned" here would start the route's own source and make a persisted
        // preference depend on worker latency.
        const playing = service.playPinnedSource();
        slow.resolve({ sources: [ALT_TWO], matchKind: 'title-year' });
        await loading;

        await expect(playing).resolves.toBe('played');
        expect(rowFor(ALT_TWO.id)?.isActive).toBe(true);
    });

    it('leaves Play alone when nothing is pinned, without waiting for the other copies', async () => {
        const lookup = createDeferred<null>();
        const search = createDeferred<DiscoveryResult>();
        pins.get.mockReturnValueOnce(lookup.promise);
        discovery.discover.mockReturnValueOnce(search.promise);
        // `bind()` watches the movie: its first run drops what came before it.
        TestBed.tick();
        const loading = service.load(MOVIE_A);

        const answered = jest.fn();
        const playing = service.playPinnedSource().then(answered);
        await new Promise((resolve) => setTimeout(resolve));
        // The pin is still being read: « nothing » would be a guess.
        expect(answered).not.toHaveBeenCalled();

        // None: the route's own film starts now, its other copies unknown.
        lookup.resolve(null);
        await playing;
        expect(answered).toHaveBeenCalledWith('unavailable');
        expect(discovery.discover).toHaveBeenCalledTimes(1);
        service.markRouteSourceActive();

        // They land under a film already playing, and take nothing from it.
        search.resolve({ sources: [ALT_TWO], matchKind: 'title-year' });
        await loading;
        expect(rowFor(CURRENT_A_ID)).toMatchObject({
            isActive: true,
            isTried: true,
        });
        expect(rowFor(ALT_TWO.id)?.isActive).toBe(false);

        await expect(service.playPinnedSource()).resolves.toBe('unavailable');
        expect(startPlayback).not.toHaveBeenCalled();
    });

    it('still waits for the copies when the pin was found under an earlier key', async () => {
        pins.get.mockResolvedValueOnce({
            matchKey: 'title:the matrix:',
            playlistId: ALT_TWO.playlistId,
            contentId: ALT_TWO.contentId,
            portalType: 'xtream',
        });
        const first = createDeferred<DiscoveryResult>();
        const second = createDeferred<DiscoveryResult>();
        discovery.discover
            .mockReturnValueOnce(first.promise)
            .mockReturnValueOnce(second.promise);
        TestBed.tick();
        const yearless = service.load({ ...MOVIE_A, year: null });
        await new Promise((resolve) => setTimeout(resolve));

        // The year lands before any row did, and this read finds no pin.
        const dated = service.load(MOVIE_A);
        const playing = service.playPinnedSource();
        await new Promise((resolve) => setTimeout(resolve));
        first.resolve({ sources: [], matchKind: 'title-year' });
        second.resolve({ sources: [ALT_TWO], matchKind: 'title-year' });
        await Promise.all([yearless, dated]);

        await expect(playing).resolves.toBe('played');
        expect(rowFor(ALT_TWO.id)?.isActive).toBe(true);
    });

    it('prefers the pinned source when failing over', async () => {
        pins.get.mockResolvedValue({
            matchKey: 'title:the matrix:1999',
            playlistId: ALT_THREE.playlistId,
            contentId: ALT_THREE.contentId,
            portalType: 'xtream',
        });
        await loadMovie([ALT_TWO, ALT_THREE]);
        vodAutoFailover.set(true);

        await expect(service.failover()).resolves.not.toBeNull();
        expect(rowFor(ALT_THREE.id)?.isActive).toBe(true);
    });

    it('round-trips a pin under the movie match key', async () => {
        await loadMovie([ALT_TWO]);
        const matchKeys: string[] = pins.get.mock.calls[0][0];
        expect(matchKeys.length).toBeGreaterThan(0);
        const pin = {
            matchKey: matchKeys[0],
            playlistId: ALT_TWO.playlistId,
            contentId: ALT_TWO.contentId,
            portalType: 'xtream',
        };

        await service.togglePin(ALT_TWO.id);

        // Both key lists travel with the write, in one transaction. This film
        // has no TMDB id, so its title key IS the canonical one and there is
        // nothing further to store it under or retire.
        expect(pins.set).toHaveBeenCalledWith(pin, [], []);
        expect(rowFor(ALT_TWO.id)?.isPinned).toBe(true);

        await service.togglePin(ALT_TWO.id);

        expect(pins.clear).toHaveBeenCalled();
        // Unpinning writes nothing further.
        expect(pins.set).toHaveBeenCalledTimes(1);
        expect(rowFor(ALT_TWO.id)?.isPinned).toBe(false);

        pins.get.mockResolvedValue(pin);
        await loadMovie([ALT_TWO]);

        expect(rowFor(ALT_TWO.id)?.isPinned).toBe(true);
        expect(rowFor(CURRENT_A_ID)?.isPinned).toBe(false);
    });
});
