import { signal, type WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    PLAYER_SOUNDS_HEARD,
    type SoundsHeardListener,
} from './controls-sounds-heard';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from './player-controls-defaults';
import { PlayerControlsComponent } from './player-controls.component';
import type {
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerController,
    PlayerTrack,
} from './player-controls.model';

const ENGLISH: PlayerTrack = {
    id: 0,
    label: 'Anglais',
    selected: true,
    language: 'en',
};
const FRENCH: PlayerTrack = {
    id: 1,
    label: 'Français',
    selected: false,
    language: 'fr',
};

// Hugo, 20 Dec 2026 at 01:25: the player view learns what a title is heard in.
describe('PlayerControlsComponent — the sounds told to the player view', () => {
    let fixture: ComponentFixture<PlayerControlsComponent> | undefined;

    async function render(listener: SoundsHeardListener | null) {
        const begin = jest.fn(() => listener);
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
            providers: [{ provide: PLAYER_SOUNDS_HEARD, useValue: { begin } }],
        }).compileComponents();
        const state: WritableSignal<PlayerControlsState> = signal({
            ...createEmptyControlsState(),
            status: 'loading',
            audioTracks: [ENGLISH],
        });
        const controller: PlayerController = {
            capabilities: signal(DEFAULT_PLAYER_CAPABILITIES),
            state,
            commands: {} as PlayerControlsCommands,
        };
        fixture = TestBed.createComponent(PlayerControlsComponent);
        fixture.componentRef.setInput('controller', controller);
        fixture.detectChanges();
        const now = (patch: Partial<PlayerControlsState>) => {
            state.update((before) => ({ ...before, ...patch }));
            fixture?.detectChanges();
        };
        return { begin, now };
    }

    afterEach(() => {
        fixture?.destroy();
        fixture = undefined;
    });

    it('tells the list once the title plays, then only a list that changed', async () => {
        const told = jest.fn();
        const { now } = await render(told);
        // Loading: the engine has not listed them all yet.
        expect(told).not.toHaveBeenCalled();

        now({ status: 'playing', audioTracks: [ENGLISH, FRENCH] });
        expect(told.mock.calls).toEqual([[[ENGLISH, FRENCH]]]);

        // Four snapshots a second, a pause, another sound chosen: the same.
        now({ positionSeconds: 1 });
        now({ audioTracks: [{ ...ENGLISH }, { ...FRENCH, selected: true }] });
        now({ status: 'paused' });
        now({ status: 'playing' });
        expect(told).toHaveBeenCalledTimes(1);

        // The sound relay lists one the element could not play.
        now({ audioTracks: [ENGLISH, FRENCH, { ...FRENCH, label: 'VFQ' }] });
        expect(told).toHaveBeenCalledTimes(2);
    });

    it('says nothing of a title without a sound listed', async () => {
        const told = jest.fn();
        const { now } = await render(told);
        now({ status: 'playing', audioTracks: [] });
        expect(told).not.toHaveBeenCalled();
    });

    it('asks once what plays, and follows nothing when nobody needs it', async () => {
        const { begin, now } = await render(null);
        now({ status: 'playing', audioTracks: [ENGLISH, FRENCH] });
        expect(begin).toHaveBeenCalledTimes(1);
    });
});
