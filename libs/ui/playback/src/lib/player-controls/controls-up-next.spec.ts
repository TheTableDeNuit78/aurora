import { WritableSignal, signal } from '@angular/core';
import { ControlsUpNext, UP_NEXT_LEAD_SECONDS } from './controls-up-next';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from './player-controls-defaults';
import type {
    PlayerControlsCapabilities,
    PlayerControlsState,
    PlayerUpNextItem,
} from './player-controls.model';

describe('ControlsUpNext', () => {
    const next: PlayerUpNextItem = {
        label: 'S01E03',
        title: 'The Third One',
        thumbnailUrl: null,
        progressPercent: null,
    };
    // Every episode gets the same 30 s lead.
    const duration = 1200;
    const lead = 30;
    let item: WritableSignal<PlayerUpNextItem | null>;
    let state: WritableSignal<PlayerControlsState>;
    let capabilities: WritableSignal<PlayerControlsCapabilities>;
    let showControls: WritableSignal<boolean>;
    let settingsOpen: WritableSignal<boolean>;
    let upNext: ControlsUpNext;

    const setState = (overrides: Partial<PlayerControlsState>) =>
        state.set({ ...createEmptyControlsState(), ...overrides });
    const at = (positionSeconds: number, durationSeconds = duration) =>
        setState({ canNextEpisode: true, durationSeconds, positionSeconds });

    beforeEach(() => {
        item = signal(next);
        state = signal(createEmptyControlsState());
        capabilities = signal({
            ...DEFAULT_PLAYER_CAPABILITIES,
            seriesNavigation: true,
        });
        showControls = signal(true);
        settingsOpen = signal(false);
        upNext = new ControlsUpNext({
            item,
            state,
            capabilities,
            showControls,
            settingsOpen,
        });
        at(duration - 30);
    });

    it('shows the next episode in the last 30 seconds', () => {
        expect(UP_NEXT_LEAD_SECONDS).toBe(30);
        expect(upNext.visible()).toBe(true);
        expect(upNext.item()).toBe(next);
        expect(upNext.remainingSeconds()).toBe(30);
    });

    it('stays hidden until the last 30 seconds', () => {
        // The old fixed 8-minute lead would already show the card here.
        at(duration - 7 * 60);
        expect(upNext.visible()).toBe(false);

        at(duration - lead - 1);
        expect(upNext.visible()).toBe(false);

        at(duration - lead);
        expect(upNext.visible()).toBe(true);
    });

    it.each([
        // The former adaptive lead (4 %, 40 s to 3 min) showed these at
        // 40 s, 53 s, 144 s and 180 s before the end.
        [10 * 60],
        [22 * 60],
        [60 * 60],
        [3 * 60 * 60],
    ])('gives a %i s episode the same 30 s lead', (length) => {
        at(length - 31, length);
        expect(upNext.visible()).toBe(false);
        at(length - 30, length);
        expect(upNext.visible()).toBe(true);
    });

    it('shows a clip shorter than the lead from its start', () => {
        at(0, 20);
        expect(upNext.visible()).toBe(true);
        expect(upNext.remainingSeconds()).toBe(20);

        // DEFAUT-VIDEO-DE-REFUS-PLACE-PERDUE-F6: not one sent in place of a
        // longer episode, whose end starts nothing.
        item.set({ ...next, playingTitleSeconds: 2601 });
        expect(upNext.visible()).toBe(false);
        at(2601 - 20, 2601);
        expect(upNext.visible()).toBe(true);
    });

    it('stays dismissed for this next episode and returns for the following one', () => {
        upNext.dismiss();
        expect(upNext.visible()).toBe(false);

        at(duration - 10);
        expect(upNext.visible()).toBe(false);

        item.set({ ...next, label: 'S01E04', title: 'Four' });
        expect(upNext.visible()).toBe(true);
    });

    it('remembers the collapse for the episode it points to', () => {
        expect(upNext.collapsed()).toBe(false);
        upNext.collapse();
        expect(upNext.collapsed()).toBe(true);

        item.set({ ...next, label: 'S01E04', title: 'Four' });
        expect(upNext.collapsed()).toBe(false);
    });

    it('needs a supplied episode, a finite duration and a series-capable engine', () => {
        item.set(null);
        expect(upNext.visible()).toBe(false);
        item.set(next);

        // The host's item is authoritative: at a season's last episode the
        // transport cannot step forward, but the next season's first can.
        setState({
            canNextEpisode: false,
            durationSeconds: duration,
            positionSeconds: duration - 20,
        });
        expect(upNext.visible()).toBe(true);

        setState({
            canNextEpisode: true,
            durationSeconds: null,
            positionSeconds: duration - 20,
        });
        expect(upNext.visible()).toBe(false);
        expect(upNext.remainingSeconds()).toBeNull();

        setState({
            canNextEpisode: true,
            isLive: true,
            durationSeconds: duration,
            positionSeconds: duration - 20,
        });
        expect(upNext.visible()).toBe(false);

        at(duration - 20);
        capabilities.set({ ...DEFAULT_PLAYER_CAPABILITIES });
        expect(upNext.visible()).toBe(false);
    });

    it('does not count down once the episode has ended', () => {
        setState({
            status: 'ended',
            canNextEpisode: true,
            durationSeconds: duration,
            positionSeconds: duration,
        });
        expect(upNext.visible()).toBe(false);
    });

    it('yields to hidden controls and to the open settings panel', () => {
        showControls.set(false);
        expect(upNext.visible()).toBe(false);
        showControls.set(true);

        settingsOpen.set(true);
        expect(upNext.visible()).toBe(false);
        settingsOpen.set(false);
        expect(upNext.visible()).toBe(true);
    });
});
