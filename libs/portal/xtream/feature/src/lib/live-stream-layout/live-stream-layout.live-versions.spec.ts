import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import type { ShownListStore } from '@iptvnator/portal/xtream/data-access';
import { LIVE_ASKED_STORAGE_PREFIX } from '@iptvnator/portal/xtream/muted-titles';
import { withoutMutedChannels } from './live-muted-channels';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import { playlist, sampleChannel } from './live-stream-layout-stubs.spec-data';

/** Lets the `.then` after `moveOn` run. */
const settle = async () => {
    for (let i = 0; i < 3; i++) await Promise.resolve();
};

const urlOf = (id: number) => `https://example.com/${id}.ts`;
const channel = (xtream_id: number, name: string, epg_channel_id?: string) => ({
    ...sampleChannel,
    xtream_id,
    name,
    epg_channel_id,
});
// Hugo's provider's names (a copy of his base, read only, 30 Nov 2026).
const france2 = channel(101, 'FR - FRANCE 2 FHD ◉', 'France2.fr');
const france2Hevc = channel(201, 'FR - FRANCE 2 HEVC', 'France2.fr');
const france2Hd = channel(211, 'FR - FRANCE 2 HD', 'France2.fr');
const belgian = channel(301, 'BE - FRANCE 2 HD', 'France2.fr');
const african = channel(311, 'AF - FRANCE 2');
const tf1 = channel(401, 'FR - TF1 HD');

/** The channels the app saw answer of late, as the sweep keeps them. */
function answered(...ids: number[]) {
    localStorage.setItem(
        `${LIVE_ASKED_STORAGE_PREFIX}${playlist.id}`,
        JSON.stringify(ids.map((id) => [id, Date.now()]))
    );
}

// C235 b and C236 a (Hugo, 30 Nov 2026 at 17:59, 18:07 and 18:12): one
// channel's versions — its name without the country nor the quality. A ⚠
// channel whose version in its own country plays starts it in its place;
// another country is only offered.
describe('Direct plays a ⚠ channel’s version that plays', () => {
    const {
        emptyList,
        hideMutedLive,
        mutedLive,
        mutedTitles,
        restoreElectron,
        xtreamStore,
    } = setupLiveStreamLayoutNativeFixture();

    afterEach(() => {
        restoreElectron();
        localStorage.removeItem(`${LIVE_ASKED_STORAGE_PREFIX}${playlist.id}`);
    });

    function open(rows: readonly unknown[]) {
        emptyList.set([...rows]);
        // « Tout », as the real store gives it: where the checker's service
        // (3R-T1) reads each channel's versions for the ⚠ it shows.
        xtreamStore.liveRootContent.mockReturnValue([...rows]);
        xtreamStore.constructStreamUrl.mockImplementation(
            (...args: unknown[]) =>
                urlOf((args[0] as { xtream_id: number }).xtream_id)
        );
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        return { fixture, component: fixture.componentInstance };
    }

    const bar = (fixture: ComponentFixture<LiveStreamLayoutComponent>) =>
        fixture.debugElement
            .queryAll(By.css('[data-test-id="live-version-choice"]'))
            .map((button) =>
                (button.nativeElement as HTMLElement).textContent?.trim()
            );

    it('starts the version of its own country that answered, under the channel’s tile', () => {
        mutedLive.set(new Set([france2.xtream_id, france2Hevc.xtream_id]));
        answered(france2Hd.xtream_id, belgian.xtream_id);
        const { fixture, component } = open([
            france2,
            belgian,
            france2Hevc,
            france2Hd,
            tf1,
        ]);

        component.playLive(france2, true);
        fixture.detectChanges();

        expect(component.activePlayback()).toEqual(
            expect.objectContaining({
                streamUrl: urlOf(france2Hd.xtream_id),
                title: 'FR - FRANCE 2 FHD',
                isLive: true,
            })
        );
        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledWith(
            france2Hd,
            undefined,
            false
        );
        // Its tile, its guide, its name: the channel's.
        expect(component['activeGuideItem']()).toBe(france2);
        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledWith(france2);
        // It plays: no bar.
        expect(bar(fixture)).toEqual([]);
    });

    it('starts France’s version on its guide for a ⚠ Belgian channel, under the channel’s tile, and takes its ⚠ off (C330 b)', () => {
        mutedLive.set(new Set([belgian.xtream_id]));
        answered(france2Hd.xtream_id);
        const { fixture, component } = open([belgian, france2, france2Hd]);

        const lists = fixture.debugElement
            .queryAll(By.css('app-grid-list, app-portal-channels-list'))
            .map(
                (list) =>
                    (
                        list.componentInstance as {
                            mutedIds: () => ReadonlySet<string> | null;
                        }
                    ).mutedIds() ?? new Set<string>()
            );
        expect(lists.length).toBeGreaterThan(0);
        for (const shown of lists)
            expect(shown.has(String(belgian.xtream_id))).toBe(false);

        component.playLive(belgian, true);
        fixture.detectChanges();

        expect(component.activePlayback()).toEqual(
            expect.objectContaining({
                streamUrl: urlOf(france2Hd.xtream_id),
                title: 'BE - FRANCE 2 HD',
                isLive: true,
            })
        );
        expect(component['activeGuideItem']()).toBe(belgian);
        expect(bar(fixture)).toEqual([]);
    });

    it('hands a refused Belgian channel to France’s on its guide, under its tile (C330 b)', async () => {
        const { fixture, component } = open([belgian, france2Hd]);
        component.playLive(belgian, true);
        fixture.detectChanges();

        component.onInlinePlaybackFailed('network-error');
        await settle();

        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(france2Hd.xtream_id)
        );
        expect(component['activeGuideItem']()).toBe(belgian);
        expect(mutedTitles.probeTitle).not.toHaveBeenCalled();
    });

    it('takes the ⚠ off a channel whose version in its own country plays, in every list', () => {
        // C236 a: France 2 FHD has a French version that answered — no ⚠;
        // « AF - FRANCE 2 » has none in its country — its ⚠ stays.
        mutedLive.set(new Set([france2.xtream_id, african.xtream_id]));
        answered(france2Hd.xtream_id, belgian.xtream_id);
        const { fixture } = open([france2, france2Hd, belgian, african, tf1]);
        fixture.detectChanges();

        const lists = fixture.debugElement
            .queryAll(By.css('app-grid-list, app-portal-channels-list'))
            .map(
                (list) =>
                    (
                        list.componentInstance as {
                            mutedIds: () => ReadonlySet<string> | null;
                        }
                    ).mutedIds() ?? new Set<string>()
            );
        expect(lists.length).toBeGreaterThan(0);
        for (const shown of lists) {
            expect(shown.has(String(france2.xtream_id))).toBe(false);
            expect(shown.has(String(african.xtream_id))).toBe(true);
        }
    });

    it('gives a verdict to the stream it was read on, never to the channel clicked', () => {
        mutedLive.set(new Set([france2.xtream_id]));
        answered(france2Hd.xtream_id);
        const { fixture, component } = open([france2, france2Hd]);
        component.playLive(france2, true);
        fixture.detectChanges();
        const playback = component.activePlayback();
        if (!playback) throw new Error('Nothing plays.');

        component.onInlinePlaybackStarted(playback);
        // C318 c: hls.js gives up where Video.js waited for ever — the
        // stream stopping for good is when its provider is asked.
        component.onInlinePlaybackFailed('network-error');

        // The ⚠ of France 2 FHD stays: its own stream never played.
        expect(mutedTitles.recordVerdict).not.toHaveBeenCalled();
        expect(mutedTitles.probeTitle).toHaveBeenCalledWith(
            'live',
            playlist.id,
            france2Hd.xtream_id,
            urlOf(france2Hd.xtream_id),
            expect.anything(),
            expect.objectContaining({ fresh: true })
        );
    });

    it('never starts a version that is not known to play, nor another country’s', () => {
        mutedLive.set(new Set([france2.xtream_id]));
        // Belgium's answered, France's HD was never asked.
        answered(belgian.xtream_id);
        const { fixture, component } = open([france2, belgian, france2Hd]);

        component.playLive(france2, true);
        fixture.detectChanges();

        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(france2.xtream_id)
        );
    });

    it('plays a channel without ⚠ as it did, its versions aside', () => {
        answered(france2Hd.xtream_id);
        const { fixture, component } = open([france2, france2Hd]);

        component.playLive(france2, true);
        fixture.detectChanges();

        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(france2.xtream_id)
        );
        expect(bar(fixture)).toEqual([]);
    });

    it('offers the other versions under the player while the stream playing is ⚠', () => {
        mutedLive.set(new Set([france2.xtream_id, france2Hevc.xtream_id]));
        answered(belgian.xtream_id);
        const { fixture, component } = open([
            african,
            france2,
            france2Hevc,
            belgian,
            france2Hd,
            tf1,
        ]);

        component.playLive(france2, true);
        fixture.detectChanges();

        // Its own country first, then its guide's, then the others; never
        // a ⚠ one (HEVC), nor another channel (TF1).
        expect(bar(fixture)).toEqual([
            'FR - FRANCE 2 HD',
            'BE - FRANCE 2 HD',
            'AF - FRANCE 2',
        ]);

        const choices = fixture.debugElement.queryAll(
            By.css('[data-test-id="live-version-choice"]')
        );
        choices[1].nativeElement.click();
        fixture.detectChanges();

        // Another country is another channel, maybe: it plays as itself.
        expect(component['activeGuideItem']()).toBe(belgian);
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(belgian.xtream_id)
        );
        expect(bar(fixture)).toEqual([]);
    });

    it('shows the bar once the channel stops and its provider says ⚠', () => {
        const { fixture, component } = open([france2, belgian]);
        component.playLive(france2, true);
        fixture.detectChanges();
        expect(bar(fixture)).toEqual([]);

        mutedLive.set(new Set([france2.xtream_id]));
        fixture.detectChanges();

        expect(bar(fixture)).toEqual(['BE - FRANCE 2 HD']);
    });

    it('tries a version in another codec after a codec error, the same name never', async () => {
        const hevc = channel(101, 'FR - M6 HEVC');
        const hevcTwin = channel(102, 'FR - M6 HEVC');
        const otherHevc = channel(103, 'FR - M6 H265');
        const fhd = channel(104, 'FR - M6 FHD');
        const { fixture, component } = open([hevc, hevcTwin, otherHevc, fhd]);
        component.playLive(hevc, true);
        fixture.detectChanges();

        component.onInlinePlaybackFailed('unsupported-codec');
        await settle();

        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(fhd.xtream_id)
        );
        expect(component['activeGuideItem']()).toBe(hevc);
        // The stream with bytes is not muted: its provider is not asked.
        expect(mutedTitles.probeTitle).not.toHaveBeenCalled();

        // That one fails too: the HEVC one under another name, last.
        component.onInlinePlaybackFailed('unsupported-codec');
        await settle();
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(otherHevc.xtream_id)
        );

        // Nothing left: the player keeps its error.
        component.onInlinePlaybackFailed('unsupported-codec');
        await settle();
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(otherHevc.xtream_id)
        );
    });

    it('hands a stopped channel to its version of the same country once no twin is left', async () => {
        const { fixture, component } = open([france2, belgian, france2Hd]);
        component.playLive(france2, true);
        fixture.detectChanges();

        component.onInlinePlaybackFailed('network-error');
        await settle();

        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(france2Hd.xtream_id)
        );
        expect(component['activeGuideItem']()).toBe(france2);
        // A version was left: the channel's provider is not asked yet.
        expect(mutedTitles.probeTitle).not.toHaveBeenCalled();

        // It stops too: its own verdict, never the channel's.
        component.onInlinePlaybackFailed('network-error');
        await settle();
        expect(mutedTitles.probeTitle).toHaveBeenCalledWith(
            'live',
            playlist.id,
            france2Hd.xtream_id,
            urlOf(france2Hd.xtream_id),
            expect.anything(),
            expect.objectContaining({ fresh: true })
        );
        // Belgium is never played in its place.
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(france2Hd.xtream_id)
        );
    });

    // C336 a (Hugo, 4 Dec 2026 at 00:15: « (a) Seulement les ⚠ vus »): the
    // switch « Masquer celles qui ne répondent pas (N) » counts and hides only
    // the ⚠ shown — « BE - FRANCE 2 HD » plays by France's on its guide.
    it('counts only the ⚠ shown, and gives the store only them to hide (C336 a)', () => {
        mutedLive.set(new Set([belgian.xtream_id, african.xtream_id]));
        answered(france2Hd.xtream_id);
        const { fixture, component } = open([belgian, france2Hd, african, tf1]);
        fixture.detectChanges();
        expect(component.liveMuted.count()).toBe(1);
        expect(xtreamStore.setMutedLiveShown).toHaveBeenLastCalledWith(
            playlist.id,
            new Set([african.xtream_id])
        );
    });

    it('gives back a ⚠ channel that plays by its version even when « Tout » left it out (C336 a)', () => {
        mutedLive.set(new Set([belgian.xtream_id, african.xtream_id]));
        answered(france2Hd.xtream_id);
        hideMutedLive.set(true);
        emptyList.set([belgian, france2Hd, african, tf1]); // the account's raw channels
        // « Tout » as the store gave it while every ⚠ was hidden: both left out
        xtreamStore.liveRootContent.mockReturnValue([france2Hd, tf1]);
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        expect(fixture.componentInstance.liveMuted.count()).toBe(1);
        expect(xtreamStore.setMutedLiveShown).toHaveBeenLastCalledWith(
            playlist.id,
            new Set([african.xtream_id])
        );
    });

    // 3R-MASQUER-N-EXE (the 5th window, in the exe on 5 Dec 2026 at 01:07,
    // on a copy of Hugo's profile; the names made up here): « Synthetic
    // Match PPV 13 » has one version, « SYNTHETIC PPV 132 » two under one
    // name — its tile shows 1409472, which sends a picture but was not
    // checked yet, and 1409372 is muted. The switch said (2) for the one ⚠
    // drawn.
    const knicks = channel(1409491, 'Synthetic Match PPV 13');
    const ppv132 = channel(1409472, 'FR: SYNTHETIC PPV 132');
    const ppv132Dead = channel(1409372, 'FR: SYNTHETIC PPV 132');

    /** The account as the real store gives it: `raw` its channels, `tiles` « Tout », one per name. */
    function account(raw: readonly unknown[], tiles: readonly unknown[]) {
        emptyList.set([...raw]);
        xtreamStore.liveRootContent.mockReturnValue([...tiles]);
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        return { fixture, muted: fixture.componentInstance.liveMuted };
    }
    /** The last ids Direct handed the store, for its switch to hide. */
    const lastHandedToStore = () => {
        const calls = xtreamStore.setMutedLiveShown.mock.calls;
        return calls[calls.length - 1]?.[1];
    };
    /** The ⚠ each of Direct's lists draws, the grid's and the side lists'. */
    const warningsDrawn = (
        fixture: ComponentFixture<LiveStreamLayoutComponent>
    ): ReadonlySet<string>[] => {
        const lists = fixture.debugElement
            .queryAll(By.css('app-grid-list, app-portal-channels-list'))
            .map(
                (list) =>
                    (
                        list.componentInstance as {
                            mutedIds: () => ReadonlySet<string> | null;
                        }
                    ).mutedIds() ?? new Set<string>()
            );
        expect(lists.length).toBeGreaterThan(0);
        return lists;
    };

    it('counts and hides only the ⚠ the grid draws, never a muted version its tile does not show (3R-MASQUER-N-EXE)', () => {
        mutedLive.set(new Set([knicks.xtream_id, ppv132Dead.xtream_id]));
        const { fixture, muted } = account(
            [knicks, ppv132, ppv132Dead],
            [knicks, ppv132]
        );
        // 1409472 was never checked: no version that plays (C236 a).
        expect(muted.uncheckedIds()?.has(String(ppv132.xtream_id))).toBe(true);
        for (const shown of warningsDrawn(fixture)) {
            expect(shown.has(String(knicks.xtream_id))).toBe(true);
            expect(shown.has(String(ppv132.xtream_id))).toBe(false);
        }
        expect(muted.count()).toBe(1);
        expect(lastHandedToStore()).toEqual(new Set([1409491]));

        // 1409472 is muted in its turn: PPV 132's tile shows its ⚠, counted
        // once, and the switch hides the tile whole — both its versions.
        mutedLive.set(
            new Set([knicks.xtream_id, ppv132Dead.xtream_id, ppv132.xtream_id])
        );
        fixture.detectChanges();
        expect(muted.count()).toBe(2);
        expect(lastHandedToStore()).toEqual(
            new Set([1409491, 1409372, 1409472])
        );
    });

    it('counts the same ⚠ with the switch on, « Tout » without what it hid (3R-MASQUER-N-EXE)', () => {
        mutedLive.set(new Set([knicks.xtream_id, ppv132Dead.xtream_id]));
        hideMutedLive.set(true);
        // « Tout » as the store gives it then: PPV 13 hidden, PPV 132 shows
        // 1409472 as before.
        const { muted } = account([knicks, ppv132, ppv132Dead], [ppv132]);
        expect(muted.count()).toBe(1);
        expect(lastHandedToStore()).toEqual(new Set([1409491]));
    });

    it('keeps a tile hidden whole with the switch on, both its muted versions (3R-MASQUER-N-EXE)', () => {
        mutedLive.set(
            new Set([knicks.xtream_id, ppv132Dead.xtream_id, ppv132.xtream_id])
        );
        hideMutedLive.set(true);
        const { muted } = account([knicks, ppv132, ppv132Dead], []);
        expect(muted.count()).toBe(2);
        expect(lastHandedToStore()).toEqual(
            new Set([1409491, 1409372, 1409472])
        );
    });

    it('counts a tile that shows its muted version, the switch off or on (3R-MASQUER-N-EXE)', () => {
        mutedLive.set(new Set([ppv132Dead.xtream_id]));
        // The provider lists the muted version first: the tile shows it.
        const off = account([ppv132Dead, ppv132], [ppv132Dead]);
        for (const shown of warningsDrawn(off.fixture))
            expect(shown.has(String(ppv132Dead.xtream_id))).toBe(true);
        expect(off.muted.count()).toBe(1);
        expect(lastHandedToStore()).toEqual(new Set([1409372]));
        off.fixture.destroy();

        // The switch hid it: « Tout » shows 1409472 under the same name.
        hideMutedLive.set(true);
        const on = account([ppv132Dead, ppv132], [ppv132]);
        expect(on.muted.count()).toBe(1);
        expect(lastHandedToStore()).toEqual(new Set([1409372]));
    });

    it('takes the ⚠ off a muted version whose twin of the same name plays, as its click plays it, the switch off or on (3R-MASQUER-N-EXE)', () => {
        mutedLive.set(new Set([ppv132Dead.xtream_id]));
        answered(ppv132.xtream_id);
        const off = account([ppv132Dead, ppv132], [ppv132Dead]);
        for (const shown of warningsDrawn(off.fixture))
            expect(shown.has(String(ppv132Dead.xtream_id))).toBe(false);
        expect(off.muted.count()).toBe(0);
        expect(lastHandedToStore()).toEqual(new Set());
        off.fixture.componentInstance.playLive(ppv132Dead, true);
        off.fixture.detectChanges();
        expect(off.fixture.componentInstance.activePlayback()?.streamUrl).toBe(
            urlOf(ppv132.xtream_id)
        );
        off.fixture.destroy();

        // The switch on changes nothing: no ⚠ to hide, none comes back.
        hideMutedLive.set(true);
        const on = account([ppv132Dead, ppv132], [ppv132]);
        expect(on.muted.count()).toBe(0);
        expect(lastHandedToStore()).toEqual(new Set());
    });

    it('hides nothing with the switch off, and with it on only the tiles drawn with ⚠ (3R-MASQUER-N-EXE)', () => {
        const mutedIds = new Set([knicks.xtream_id, ppv132Dead.xtream_id]);
        mutedLive.set(mutedIds);
        const rows = [knicks, ppv132, ppv132Dead];
        account(rows, [knicks, ppv132]);
        const handed = lastHandedToStore() ?? new Set<number>();
        // The store's own rule, the grid's and the guide's (C108 A).
        const store = (hide: boolean): ShownListStore => ({
            selectedContentType: signal('live' as const),
            currentPlaylist: signal({ id: playlist.id }),
            mutedLive: signal({ playlistId: playlist.id, ids: mutedIds }),
            mutedLiveShown: signal({ playlistId: playlist.id, ids: handed }),
            hideMutedLive: signal(hide),
        });
        expect(withoutMutedChannels(store(false), rows)).toBe(rows);
        // PPV 132 stays, its tile showing 1409472 without ⚠.
        expect(withoutMutedChannels(store(true), rows)).toEqual([
            ppv132,
            ppv132Dead,
        ]);
    });
});
