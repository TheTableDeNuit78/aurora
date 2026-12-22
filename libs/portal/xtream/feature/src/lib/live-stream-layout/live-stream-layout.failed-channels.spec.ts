import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import { DownloadsService } from '@iptvnator/services';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import { PlayingStreamsService } from '@iptvnator/ui/playback';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import {
    StubWebPlayerViewComponent,
    playlist,
    sampleChannel,
} from './live-stream-layout-stubs.spec-data';

const URL_101 = 'https://example.com/live.ts';
const ID = sampleChannel.xtream_id;

const flush = async () => {
    for (let turn = 0; turn < 8; turn++) await Promise.resolve();
};

// 3R-ENLEVER-NE-REPONDENT-PAS-F4 (Hugo, 18 Dec 2026 at 23:19: « en vrai c'est
// chiant si ça fouille en arrière-plan »): Direct asks the provider nothing of
// its channels. One he started and that failed is remembered while the app is
// open, for its twins and versions alone; the account is read once, after a
// refusal only, to say when somebody else is on it (C179).
describe('Direct and a channel that fails', () => {
    const { restoreElectron, startOf, streamFailover, xtreamStore } =
        setupLiveStreamLayoutNativeFixture();
    const accountOf = (active: string) => ({
        user_info: { active_cons: active, max_connections: '1' },
    });
    const getAccountInfo = jest.fn(async () => accountOf('0'));

    beforeEach(() => {
        localStorage.clear();
        getAccountInfo.mockReset().mockResolvedValue(accountOf('0'));
        TestBed.overrideProvider(XtreamApiService, {
            useValue: { getAccountInfo, cancelSession: jest.fn() },
        });
        TestBed.overrideProvider(DownloadsService, {
            useValue: { downloads: () => [] },
        });
    });
    afterEach(restoreElectron);

    function playing() {
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance;
        component.playLive(sampleChannel, true);
        fixture.detectChanges();
        const player = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        ).componentInstance as StubWebPlayerViewComponent;
        const fail = async () => {
            player.playbackFailed.emit('network-error');
            await flush();
            fixture.detectChanges();
        };
        return { fixture, component, player, fail };
    }

    /** The playback Direct holds once a channel was played. */
    function heldPlayback(component: LiveStreamLayoutComponent) {
        const playback = component.activePlayback();
        if (!playback) throw new Error('No channel is playing.');
        return playback;
    }

    /** Its server refuses the player at its first request. */
    function refused(status?: number) {
        const streams = TestBed.inject(PlayingStreamsService);
        streams.begin(URL_101);
        streams.refused(URL_101, status);
    }

    it('asks nothing as Direct opens, nor as a channel starts', async () => {
        const { component } = playing();
        await flush();

        expect(getAccountInfo).not.toHaveBeenCalled();
        expect(startOf(ID)).toBeNull();

        component.onInlinePlaybackStarted(heldPlayback(component));
        expect(startOf(ID)).toBe(true);
        expect(getAccountInfo).not.toHaveBeenCalled();
    });

    it('opens no stream of its own once a channel stops, and keeps nothing on disk for it', async () => {
        const { fail } = playing();
        xtreamStore.constructStreamUrl.mockClear();

        refused(404);
        await fail();

        expect(startOf(ID)).toBe(false);
        expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();
        expect(
            Object.keys(localStorage).filter((key) => /muted|asked/.test(key))
        ).toEqual([]);
    });

    it('reads the account once after a refusal without a code, nobody else on it: the channel’s own (S2-1)', async () => {
        const { player, fail } = playing();

        refused();
        await fail();

        expect(getAccountInfo).toHaveBeenCalledTimes(1);
        expect(getAccountInfo).toHaveBeenCalledWith(
            {
                serverUrl: playlist.serverUrl,
                username: playlist.username,
                password: playlist.password,
                userAgent: undefined,
            },
            expect.objectContaining({ suppressErrorLog: true })
        );
        expect(startOf(ID)).toBe(false);
        expect(player.accountInUse()).toBe(false);
    });

    // C179 (Hugo, 29 Nov 2026 at 02:27: « s'il y a déjà une personne dessus,
    // mettre du coup le message. Pour dire qu'il y a quelqu'un sur le
    // compte »).
    it('tells the player somebody else is on the account, until the channel plays (C179)', async () => {
        getAccountInfo.mockResolvedValue(accountOf('1'));
        const { fixture, component, player, fail } = playing();
        expect(player.accountInUse()).toBe(false);

        refused(407);
        await fail();

        expect(player.accountInUse()).toBe(true);
        // Somebody else's place says nothing of the channel.
        expect(startOf(ID)).toBeNull();

        player.playbackStarted.emit(heldPlayback(component));
        fixture.detectChanges();
        expect(player.accountInUse()).toBe(false);
        expect(startOf(ID)).toBe(true);
    });

    it.each([404, 410])(
        'a %i is the channel’s own, whoever is on the account: nothing read, nobody named',
        async (status) => {
            getAccountInfo.mockResolvedValue(accountOf('1'));
            const { player, fail } = playing();

            refused(status);
            await fail();

            expect(startOf(ID)).toBe(false);
            expect(getAccountInfo).not.toHaveBeenCalled();
            expect(player.accountInUse()).toBe(false);
        }
    );

    it('a 503 says nothing of the channel, nor of the account', async () => {
        const { fail } = playing();

        refused(503);
        await fail();

        expect(startOf(ID)).toBeNull();
        expect(getAccountInfo).not.toHaveBeenCalled();
    });

    it('remembers nothing after a codec or DRM error: bytes came', async () => {
        const { component } = playing();

        component.onInlinePlaybackFailed('unsupported-codec');
        component.onInlinePlaybackFailed('drm-or-encryption');
        await flush();

        expect(startOf(ID)).toBeNull();
        expect(getAccountInfo).not.toHaveBeenCalled();
    });

    it('remembers nothing of a catch-up programme: the channel itself may answer', async () => {
        const { component, fail } = playing();
        component['panelCatchupProgram'].set({
            title: 'Journal',
        } as EpgProgram);

        refused(404);
        await fail();

        expect(startOf(ID)).toBeNull();
    });

    // 3R-WARN-DES-ECHEC (C361 a's choice (b), 5 Dec 2026): Hugo's dead
    // channel answered the player, sent nothing and failed at +11 s.
    describe('3R-WARN-DES-ECHEC: its server answered, no picture came', () => {
        const answered = (at?: number) =>
            TestBed.inject(PlayingStreamsService).answered(URL_101, at);

        it('is known to fail at once, with nothing read', async () => {
            const { fail } = playing();
            answered();
            await fail();
            expect(startOf(ID)).toBe(false);
            expect(getAccountInfo).not.toHaveBeenCalled();
        });

        it('not when its picture had come', async () => {
            const { component, fail } = playing();
            component.onInlinePlaybackStarted(heldPlayback(component));
            answered();
            await fail();
            expect(startOf(ID)).toBe(true);
        });

        it('not without an answer: nothing was opened (C179)', async () => {
            const { fail } = playing();
            await fail();
            expect(startOf(ID)).toBeNull();
        });

        it('not on another attempt’s answer, 2 s old or more', async () => {
            const { fail } = playing();
            answered(Date.now() - 2_000);
            await fail();
            expect(startOf(ID)).toBeNull();
        });

        it('not when another address of the account takes over', async () => {
            const { fail } = playing();
            streamFailover.moveOn.mockResolvedValueOnce(true);
            answered();
            await fail();
            expect(startOf(ID)).toBeNull();
        });
    });
});
