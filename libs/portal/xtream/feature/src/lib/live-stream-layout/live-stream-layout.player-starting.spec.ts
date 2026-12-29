import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { afterTheImage } from '@iptvnator/pipes';
import { PLAYER_START_ROUND } from '@iptvnator/ui/playback';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import {
    sampleChannel,
    StubGridListComponent,
    StubWebPlayerViewComponent,
} from './live-stream-layout-stubs.spec-data';

const ROOT = resolve(__dirname, '../../../../../../..');
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

/** Lets the `.then` after `confirmStart` run. */
const settle = async () => {
    for (let i = 0; i < 3; i++) await Promise.resolve();
};

// 3R-ROND-LECTEUR: a narrow list hides the row's logo, so its spinner; the
// same spinner turns in the middle of Direct's own player while the row's
// turns (`liveStartingIds`), as long as that player is on the page and the
// guide is closed.
describe('Direct shows its starting spinner in the middle of the player (3R-ROND-LECTEUR)', () => {
    const { accountFull, emptyList, restoreElectron } =
        setupLiveStreamLayoutNativeFixture();

    afterEach(restoreElectron);

    function open() {
        // Its twin: another id of the same channel, as in the
        // « Compte plein » spec.
        const twin = {
            ...sampleChannel,
            xtream_id: sampleChannel.xtream_id + 1,
        };
        emptyList.set([sampleChannel, twin]);
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        const round = () =>
            fixture.nativeElement.querySelector(
                '[data-test-id="live-player-starting"]'
            ) as HTMLElement | null;
        const all = () =>
            fixture.nativeElement.querySelectorAll(
                '[data-test-id="live-player-starting"]'
            ) as NodeListOf<HTMLElement>;
        const player = () =>
            fixture.nativeElement.querySelector(
                '.video-player'
            ) as HTMLElement | null;
        return {
            component: fixture.componentInstance,
            fixture,
            round,
            all,
            player,
            twin,
        };
    }

    it('turns in the middle of the player past « go » until the first picture', async () => {
        accountFull.holds.mockReturnValue(false);
        const { component, fixture, round, player } = open();
        component.playLive(sampleChannel, true);
        await settle();
        expect(accountFull.confirmStart).toHaveBeenCalledTimes(1);
        fixture.detectChanges();
        expect(round()).not.toBeNull();
        expect(round()?.tagName.toLowerCase()).toBe('mat-spinner');
        expect(round()?.style.width).toBe('48px');
        expect(round()?.style.height).toBe('48px');
        expect(round()?.parentElement).toBe(player());
        expect(round()?.parentElement).toBe(
            fixture.nativeElement.querySelector('app-web-player-view')
                ?.parentElement
        );
        expect(round()?.textContent?.trim()).toBe('');
        expect(player()?.getAttribute('aria-busy')).toBe('true');
        expect(round()?.getAttribute('aria-hidden')).toBe('true');
        expect(Array.from(component['liveStartingIds']())).toEqual([
            String(sampleChannel.xtream_id),
        ]);

        const playback = component.activePlayback();
        expect(playback).not.toBeNull();
        const started = playback as NonNullable<typeof playback>;
        // An older playback's picture says nothing of this start.
        component.onInlinePlaybackStarted({ ...started, title: 'older' });
        fixture.detectChanges();
        expect(round()).not.toBeNull();
        component.onInlinePlaybackStarted(started);
        fixture.detectChanges();
        expect(round()).toBeNull();
        expect(player()?.getAttribute('aria-busy')).toBeNull();
        expect(component['liveStartingIds']().size).toBe(0);
    });

    it('follows the mark step by step: a twin taking over, the start failing, the stop', async () => {
        accountFull.holds.mockReturnValue(false);
        const { component, fixture, round, all, player } = open();
        const marked = () => component['liveStartingIds']().size;
        const ids = () => Array.from(component['liveStartingIds']());
        const step = async () => {
            await settle();
            fixture.detectChanges();
            expect(round() !== null).toBe(
                component['liveStartingIds']().size > 0
            );
            expect(all().length).toBe(
                component['liveStartingIds']().size > 0 ? 1 : 0
            );
            expect(player()?.getAttribute('aria-busy') === 'true').toBe(
                round() !== null
            );
        };

        component.playLive(sampleChannel, true);
        await step();
        expect(marked()).toBe(1);
        expect(ids()).toEqual([String(sampleChannel.xtream_id)]);
        // 3R-ROND-JUMELLE: its twin takes over in silence, the mark kept…
        component.onInlinePlaybackFailed('network-error');
        await step();
        expect(marked()).toBe(1);
        expect(component['liveStandIn']()?.xtream_id).toBe(
            sampleChannel.xtream_id + 1
        );
        expect(ids()).toEqual([String(sampleChannel.xtream_id)]);
        // …and the start fails for good once no twin is left.
        component.onInlinePlaybackFailed('network-error');
        await step();
        expect(marked()).toBe(0);
        expect(ids()).toEqual([]);

        component.playLive(sampleChannel, true);
        await step();
        expect(marked()).toBe(1);
        expect(ids()).toEqual([String(sampleChannel.xtream_id)]);
        component['stopInlinePlayback']();
        await step();
        expect(all().length).toBe(0);
        expect(marked()).toBe(0);
        expect(player()).toBeNull();
    });

    it('shows one spinner for two clicks on the same channel, past « go » until the first picture', async () => {
        accountFull.holds.mockReturnValue(false);
        const { component, fixture, all } = open();
        component.playLive(sampleChannel, true);
        component.playLive(sampleChannel, true);
        fixture.detectChanges();
        expect(component['liveStartingIds']().size).toBe(1);
        // No player yet: only the clicked tile of the grid shows it.
        expect(all().length).toBe(0);
        const grid = fixture.debugElement.query(
            By.directive(StubGridListComponent)
        );
        expect(grid).not.toBeNull();
        expect(Array.from(grid.componentInstance.startingIds() ?? [])).toEqual([
            String(sampleChannel.xtream_id),
        ]);
        await settle();
        expect(accountFull.confirmStart).toHaveBeenCalledTimes(2);
        fixture.detectChanges();
        expect(component['liveStartingIds']().size).toBe(1);
        expect(all().length).toBe(1);
        // Its first picture drops the mark of both clicks.
        const playback = component.activePlayback();
        expect(playback).not.toBeNull();
        if (playback) component.onInlinePlaybackStarted(playback);
        fixture.detectChanges();
        expect(component['liveStartingIds']().size).toBe(0);
        expect(all().length).toBe(0);
    });

    it('follows the mark through the « Compte plein » question: waiting, refused, failed', async () => {
        accountFull.holds.mockReturnValue(false);
        const { component, fixture, all, player, twin } = open();
        // holds() is forced false while a channel plays: in the app the
        // playing player makes it true (`notePlayingStream`), so the question
        // never waits with the player on screen; only so are the mark's
        // drops (« no », a failure) seen under the player here.
        component.playLive(sampleChannel, true);
        await settle();
        fixture.detectChanges();
        const playing = component.activePlayback();
        expect(playing).not.toBeNull();
        if (playing) component.onInlinePlaybackStarted(playing);
        fixture.detectChanges();
        expect(player()).not.toBeNull();
        expect(all().length).toBe(0);

        let answer!: (go: boolean) => void;
        accountFull.confirmStart.mockReturnValueOnce(
            new Promise<boolean>((r) => (answer = r))
        );
        component.playLive(twin, true);
        fixture.detectChanges();
        expect(component['liveStartingIds']().size).toBe(1);
        expect(Array.from(component['liveStartingIds']())).toEqual([
            String(twin.xtream_id),
        ]);
        expect(all().length).toBe(1);
        expect(player()?.getAttribute('aria-busy')).toBe('true');

        answer(false);
        await settle();
        fixture.detectChanges();
        expect(component['liveStartingIds']().size).toBe(0);
        expect(player()).not.toBeNull();
        expect(component.activePlayback()).toBe(playing);
        expect(all().length).toBe(0);
        expect(player()?.getAttribute('aria-busy')).toBeNull();

        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {
            /* expected */
        });
        try {
            const offline = new Error('offline');
            accountFull.confirmStart.mockRejectedValueOnce(offline);
            component.playLive(twin, true);
            fixture.detectChanges();
            expect(all().length).toBe(1);
            await settle();
            fixture.detectChanges();
            expect(component['liveStartingIds']().size).toBe(0);
            expect(component['activeLiveItemId']()).toBe(
                sampleChannel.xtream_id
            );
            expect(component.activePlayback()).toBe(playing);
            expect(all().length).toBe(0);
            expect(player()?.getAttribute('aria-busy')).toBeNull();
            expect(warn).toHaveBeenCalledWith(
                '[Direct] « Compte plein » failed',
                expect.any(Error)
            );
            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn.mock.calls[0][1]).toBe(offline);
        } finally {
            warn.mockRestore();
        }
    });

    it('shows none for a zap that asks nothing', async () => {
        accountFull.holds.mockReturnValue(true);
        const { component, fixture, all, player } = open();
        component.playLive(sampleChannel, true);
        await settle();
        fixture.detectChanges();
        expect(player()).not.toBeNull();
        expect(all().length).toBe(0);
        expect(accountFull.confirmStart).not.toHaveBeenCalled();
        expect(component['liveStartingIds']().size).toBe(0);
        expect(player()?.getAttribute('aria-busy')).toBeNull();
    });

    it('drops the spinner when a zap that asks nothing follows a start still turning', async () => {
        accountFull.holds.mockReturnValue(false);
        const { component, fixture, all, player, twin } = open();
        component.playLive(sampleChannel, true);
        await settle();
        fixture.detectChanges();
        expect(all().length).toBe(1);
        // The app now reads from the account: the zap asks nothing.
        accountFull.holds.mockReturnValue(true);
        component.playLive(twin, true);
        await settle();
        fixture.detectChanges();
        expect(component['liveStartingIds']().size).toBe(0);
        expect(player()).not.toBeNull();
        expect(all().length).toBe(0);
        expect(component['activeLiveItemId']()).toBe(twin.xtream_id);
        expect(accountFull.confirmStart).toHaveBeenCalledTimes(1);
        expect(player()?.getAttribute('aria-busy')).toBeNull();
    });

    it("shows it in Direct's own player, the only one left (3R-LECTEURS-P18F-2-3)", async () => {
        accountFull.holds.mockReturnValue(false);
        const { component, fixture, all, player } = open();
        component.playLive(sampleChannel, true);
        await settle();
        fixture.detectChanges();
        expect(all().length).toBe(1);
        expect(accountFull.confirmStart).toHaveBeenCalledTimes(1);
        expect(component['liveStartingIds']().size).toBe(1);
        expect(component.activePlayback()?.streamUrl).toBeTruthy();
        expect(component['activeLiveItemId']()).toBe(sampleChannel.xtream_id);
        expect(player()).not.toBeNull();
    });

    it('shows none while the guide is open, the start still marked', async () => {
        accountFull.holds.mockReturnValue(false);
        const { component, fixture, all, player } = open();
        component.playLive(sampleChannel, true);
        await settle();
        fixture.detectChanges();
        expect(component['liveStartingIds']().size).toBe(1);
        expect(all().length).toBe(1);
        component.guide.open();
        fixture.detectChanges();
        expect(component.guide.isOpen()).toBe(true);
        expect(component['liveStartingIds']().size).toBe(1);
        expect(all().length).toBe(0);
        expect(player()).not.toBeNull();
        expect(player()?.getAttribute('aria-busy')).toBeNull();
        // 5-GUIDE-OUVRIR-COMMANDES-CACHEES-F5: its unseen controls wait for
        // the guide's first image, no longer.
        expect(player()?.classList).toContain('video-player--docking');
        await new Promise<void>((done) => afterTheImage(window, done));
        fixture.detectChanges();
        expect(player()?.classList).not.toContain('video-player--docking');
        // The guide closed again: the start still runs, its spinner is back.
        component.guide.close();
        fixture.detectChanges();
        expect(component.guide.isOpen()).toBe(false);
        expect(all().length).toBe(1);
        expect(player()?.getAttribute('aria-busy')).toBe('true');
    });

    // 3R-ROND-LECTEUR-COMMUN-F4 (C515 C — Hugo, 11 Dec 2026 at 18:26:
    // « 515C »): the player's own waiting round keeps quiet while this one
    // shows — never two rounds one over the other.
    it('tells its player when its round shows, so the player’s own keeps quiet', async () => {
        accountFull.holds.mockReturnValue(false);
        const { component, fixture, all } = open();
        component.playLive(sampleChannel, true);
        await settle();
        fixture.detectChanges();
        const host = fixture.debugElement
            .query(By.directive(StubWebPlayerViewComponent))
            .injector.get(PLAYER_START_ROUND);
        const step = (shown: boolean) => {
            fixture.detectChanges();
            expect(all().length).toBe(shown ? 1 : 0);
            expect(host.showsStartRound()).toBe(shown);
        };
        step(true);
        component.guide.open();
        step(false);
        component.guide.close();
        step(true);
        const playback = component.activePlayback();
        expect(playback).not.toBeNull();
        if (playback) component.onInlinePlaybackStarted(playback);
        step(false);
    });

    it('shows none once the guide closes if the picture came while it was open', async () => {
        accountFull.holds.mockReturnValue(false);
        const { component, fixture, all, player } = open();
        component.playLive(sampleChannel, true);
        await settle();
        fixture.detectChanges();
        expect(component['liveStartingIds']().size).toBe(1);
        component.guide.open();
        fixture.detectChanges();
        expect(component.guide.isOpen()).toBe(true);
        const playback = component.activePlayback();
        expect(playback).not.toBeNull();
        if (playback) component.onInlinePlaybackStarted(playback);
        fixture.detectChanges();
        expect(component['liveStartingIds']().size).toBe(0);
        component.guide.close();
        fixture.detectChanges();
        expect(component.guide.isOpen()).toBe(false);
        expect(all().length).toBe(0);
        expect(player()).not.toBeNull();
        expect(player()?.getAttribute('aria-busy')).toBeNull();
    });
});

describe('Direct draws its player spinner as the row’s (3R-ROND-LECTEUR)', () => {
    it('sits in the middle in a dark round, takes no click, hides 300 ms, over the picture and under the controls, the player its box', () => {
        const css = compile(
            resolve(__dirname, 'live-stream-layout.component.scss'),
            { loadPaths: [resolve(ROOT, 'node_modules')], quietDeps: true }
        )
            .css.replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\s+/g, ' ');
        const block = /\.live-player-starting \{([^}]*)\}/.exec(css)?.[1] ?? '';
        expect(block).toContain('position: absolute;');
        expect(block).toContain('inset: 0;');
        expect(block).toContain('margin: auto;');
        expect(block).toContain('border-radius: 50%;');
        expect(block).toContain('background: rgba(0, 0, 0, 0.55);');
        expect(block).toContain('box-shadow: 0 0 0 4px rgba(0, 0, 0, 0.55);');
        expect(block).toContain('z-index: 1;');
        expect(block).toContain('opacity: 0;');
        expect(block).toContain('pointer-events: none;');
        expect(block).toContain(
            'animation: live-player-starting-in 150ms ease-out 300ms forwards;'
        );
        // The whole block, in the source's order: no contrary declaration
        // (a later `opacity: 1;`, `pointer-events: auto;`) slips in.
        expect(block.trim()).toBe(
            [
                'position: absolute;',
                'inset: 0;',
                'z-index: 1;',
                'margin: auto;',
                'border-radius: 50%;',
                'background: rgba(0, 0, 0, 0.55);',
                'box-shadow: 0 0 0 4px rgba(0, 0, 0, 0.55);',
                'opacity: 0;',
                'pointer-events: none;',
                'animation: live-player-starting-in 150ms ease-out 300ms forwards;',
            ].join(' ')
        );
        // One rule only draws the round: a second one (a media query, a
        // later override) would escape the block read above.
        expect(css.split('.live-player-starting').length - 1).toBe(2);
        // Never on a phone, where the player is fixed and already the round's
        // box (3R-TEL-LECTEUR-DIRECT-F5).
        expect(css).toContain(
            '.video-player:not(.live-player-phone):has(> .live-player-starting) { position: relative; }'
        );
        expect(css).toContain(
            '@keyframes live-player-starting-in { to { opacity: 1; } }'
        );
    });
});
