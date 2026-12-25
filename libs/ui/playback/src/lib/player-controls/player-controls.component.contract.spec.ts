import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from './player-controls-defaults';
import { PlayerControlsComponent } from './player-controls.component';
import type {
    PlayerControlsCapabilities,
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerController,
} from './player-controls.model';

interface FakeController {
    controller: PlayerController;
    capabilities: WritableSignal<PlayerControlsCapabilities>;
    state: WritableSignal<PlayerControlsState>;
    commands: jest.Mocked<PlayerControlsCommands>;
}

const PLAYER_CONTROLS_STYLE_SOURCE = readFileSync(
    resolve(
        process.cwd(),
        'libs/ui/playback/src/lib/player-controls/player-controls.component.scss'
    ),
    'utf8'
);

function createFakeController(): FakeController {
    const capabilities = signal({ ...DEFAULT_PLAYER_CAPABILITIES });
    const state = signal(createEmptyControlsState());
    const commands: jest.Mocked<PlayerControlsCommands> = {
        togglePlay: jest.fn(),
        seekTo: jest.fn(),
        seekBy: jest.fn(),
        setVolume: jest.fn(),
        setAudioTrack: jest.fn(),
        setSubtitleTrack: jest.fn(),
        addExternalSubtitleFile: jest.fn(),
        setSubtitleDelay: jest.fn(),
        setSubtitleStyle: jest.fn(),
        setQualityLevel: jest.fn(),
        setPlaybackSpeed: jest.fn(),
        setAspectRatio: jest.fn(),
        togglePictureInPicture: jest.fn(),
    };
    return {
        controller: { capabilities, state, commands },
        capabilities,
        state,
        commands,
    };
}

describe('PlayerControlsComponent capability contract', () => {
    const fixtures: ComponentFixture<PlayerControlsComponent>[] = [];
    const surfaces: HTMLElement[] = [];

    beforeEach(async () => {
        localStorage.removeItem('volume');
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
        }).compileComponents();
    });

    afterEach(() => {
        for (const fixture of fixtures.splice(0)) {
            fixture.destroy();
        }
        for (const surface of surfaces.splice(0)) {
            surface.remove();
        }
    });

    function createControls(
        fake: FakeController,
        surface: HTMLElement | null = null
    ): ComponentFixture<PlayerControlsComponent> {
        const fixture = TestBed.createComponent(PlayerControlsComponent);
        fixture.componentRef.setInput('controller', fake.controller);
        if (surface) {
            fixture.componentRef.setInput('playerSurface', surface);
        }
        fixture.detectChanges();
        fixtures.push(fixture);
        return fixture;
    }

    function createSurface(): HTMLElement {
        const surface = document.createElement('div');
        document.body.appendChild(surface);
        surfaces.push(surface);
        return surface;
    }

    function pressKey(key: string): boolean {
        const event = new KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
        });
        document.dispatchEvent(event);
        return event.defaultPrevented;
    }

    it('lets the compact action cluster wrap instead of clipping or scrolling', () => {
        const narrowActionsRule =
            PLAYER_CONTROLS_STYLE_SOURCE.match(
                /\.player-controls__actions\s*\{([\s\S]*?)\}/g
            )?.at(-1) ?? '';

        expect(PLAYER_CONTROLS_STYLE_SOURCE).toContain(
            '@container player-controls (max-width: 719px)'
        );
        expect(narrowActionsRule).toContain('flex-wrap: wrap');
        expect(narrowActionsRule).toContain('overflow: visible');
        expect(narrowActionsRule).not.toContain('overflow-x: auto');
    });

    it('holds back only a dock nobody sees while the guide opens', () => {
        const held = PLAYER_CONTROLS_STYLE_SOURCE.match(
            /[^{}]*\{\s*content-visibility: hidden;\s*\}/g
        );
        expect(held).toHaveLength(1);
        expect(held?.[0]).toMatch(
            /:host-context\(\.video-player--docking\)\s+\.player-controls__bar:not\(\.player-controls__bar--visible\) \{/
        );
    });

    // 3R-ST-VOILE: the dock's backdrop covered 55% of the player, and the
    // subtitle line lifted above the dock (drawn inside the <video>, under
    // it) kept 53% of its light in the exe. It now backs the dock's measured
    // room plus a 40px fade, 0.82 to transparent (the old app's dock shade),
    // and only drops back to its fallback height after the fade-out.
    it('keeps the bottom scrim to the dock room plus a 40px fade, clear of the lifted subtitle line', () => {
        const rule = (selector: string) =>
            PLAYER_CONTROLS_STYLE_SOURCE.match(
                new RegExp(`\\n${selector}\\s*\\{([^}]*)\\}`)
            )?.[1] ?? '';
        const scrim = rule('\\.player-controls__bottom-scrim');
        const shown = rule('\\.player-controls__bottom-scrim--visible');

        expect(scrim).toMatch(
            /height:\s*calc\(var\(--player-captions-lift,\s*104px\)\s*\+\s*40px\)/
        );
        expect(scrim).toMatch(
            /linear-gradient\(\s*to top,\s*rgba\(var\(--pc-scrim-ink\), 0\.82\) 0%,\s*rgba\(var\(--pc-scrim-ink\), 0\) 100%\s*\)/
        );
        expect(scrim).not.toMatch(/55%|0\.92/);
        // Hiding: the height waits for the 200ms fade; showing: at once.
        expect(scrim).toMatch(/height 0s linear 200ms/);
        expect(shown).toMatch(/transition:\s*opacity 200ms ease-out -16ms;/);
        expect(shown).not.toContain('height');
    });

    it('routes shortcuts to the player the user interacted with most recently', () => {
        const first = createFakeController();
        const second = createFakeController();
        createControls(first, createSurface());
        const secondSurface = createSurface();
        const secondFixture = createControls(second, secondSurface);

        pressKey('k');
        expect(first.commands.togglePlay).toHaveBeenCalledTimes(1);
        expect(second.commands.togglePlay).not.toHaveBeenCalled();

        secondSurface.dispatchEvent(new MouseEvent('pointermove'));
        pressKey('k');
        expect(first.commands.togglePlay).toHaveBeenCalledTimes(1);
        expect(second.commands.togglePlay).toHaveBeenCalledTimes(1);

        secondFixture.destroy();
        fixtures.splice(fixtures.indexOf(secondFixture), 1);
        pressKey('k');
        expect(first.commands.togglePlay).toHaveBeenCalledTimes(2);
    });

    it('requires the volume capability for volume shortcuts', () => {
        const fake = createFakeController();
        const fixture = createControls(fake);

        expect(pressKey('ArrowDown')).toBe(false);
        expect(pressKey('m')).toBe(false);
        expect(fake.commands.setVolume).not.toHaveBeenCalled();

        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            volume: true,
        });
        fixture.detectChanges();
        expect(pressKey('ArrowDown')).toBe(true);
        expect(fake.commands.setVolume).toHaveBeenCalledWith(0.95);
    });

    it.each(['dialog', 'alertdialog'])(
        'leaves focused %s regions in charge of scrolling while a player is mounted',
        (role) => {
            const fake = createFakeController();
            fake.capabilities.set({
                ...DEFAULT_PLAYER_CAPABILITIES,
                volume: true,
                seek: true,
                fullscreen: true,
            });
            fake.state.update((state) => ({ ...state, canSeek: true }));
            createControls(fake, createSurface());
            const dialog = createSurface();
            dialog.setAttribute('role', role);
            const region = document.createElement('div');
            region.tabIndex = 0;
            region.setAttribute('role', 'region');
            dialog.appendChild(region);
            region.focus();
            // Ignore controller initialization before the user presses keys.
            fake.commands.setVolume.mockClear();

            for (const key of [
                ' ',
                'k',
                'ArrowUp',
                'ArrowDown',
                'ArrowLeft',
                'ArrowRight',
                'f',
                'm',
            ]) {
                const event = new KeyboardEvent('keydown', {
                    key,
                    bubbles: true,
                    cancelable: true,
                });
                region.dispatchEvent(event);
                expect(event.defaultPrevented).toBe(false);
            }
            expect(fake.commands.togglePlay).not.toHaveBeenCalled();
            expect(fake.commands.seekBy).not.toHaveBeenCalled();
            expect(fake.commands.setVolume).not.toHaveBeenCalled();

            dialog.remove();
            expect(pressKey('ArrowDown')).toBe(true);
            expect(fake.commands.setVolume).toHaveBeenCalledWith(0.95);
        }
    );

    it('applies persisted volume before reconciling the first controller snapshot', () => {
        localStorage.setItem('volume', '0.3');
        const fake = createFakeController();
        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            volume: true,
        });
        fake.state.set({
            ...createEmptyControlsState(),
            volume: 1,
        });

        const fixture = createControls(fake);

        expect(fake.commands.setVolume).toHaveBeenCalledTimes(1);
        expect(fake.commands.setVolume).toHaveBeenCalledWith(0.3);
        expect(fixture.componentInstance.displayVolume()).toBe(0.3);
    });

    it('requires both seek capability and seekable state for seek shortcuts', () => {
        const fake = createFakeController();
        const fixture = createControls(fake);
        fake.state.set({
            ...createEmptyControlsState(),
            canSeek: true,
            durationSeconds: 600,
        });
        fixture.detectChanges();

        expect(pressKey('ArrowRight')).toBe(false);
        expect(fake.commands.seekBy).not.toHaveBeenCalled();

        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            seek: true,
        });
        fake.state.set({
            ...createEmptyControlsState(),
            canSeek: false,
            durationSeconds: 600,
        });
        fixture.detectChanges();
        expect(pressKey('ArrowRight')).toBe(false);
        expect(fake.commands.seekBy).not.toHaveBeenCalled();

        fake.state.set({
            ...createEmptyControlsState(),
            canSeek: true,
            durationSeconds: 600,
        });
        fixture.detectChanges();
        expect(pressKey('ArrowRight')).toBe(true);
        expect(fake.commands.seekBy).toHaveBeenCalledWith(5);
    });

    it('closes menus when their runtime availability disappears', () => {
        const fake = createFakeController();
        const fixture = createControls(fake);
        const component = fixture.componentInstance;

        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            audioTracks: true,
        });
        fake.state.set({
            ...createEmptyControlsState(),
            audioTracks: [
                { id: 1, label: 'English', selected: true },
                { id: 2, label: 'German', selected: false },
            ],
        });
        fixture.detectChanges();
        component.settings.open('audio');
        expect(component.menus.settingsOpen()).toBe(true);

        fake.state.set({
            ...createEmptyControlsState(),
            audioTracks: [{ id: 1, label: 'English', selected: true }],
        });
        fixture.detectChanges();
        expect(component.anyMenuOpen()).toBe(false);

        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            playbackSpeed: true,
        });
        fixture.detectChanges();
        component.settings.open('speed');
        expect(component.menus.settingsOpen()).toBe(true);

        fake.capabilities.set({ ...DEFAULT_PLAYER_CAPABILITIES });
        fixture.detectChanges();
        expect(component.anyMenuOpen()).toBe(false);

        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            volume: true,
        });
        fixture.detectChanges();
        component.volumeInteractions.hoverEnter();
        expect(component.menus.volumeOpen()).toBe(true);

        fixture.componentRef.setInput('showControls', false);
        fixture.detectChanges();
        expect(component.anyMenuOpen()).toBe(false);
    });

    it('renders the quality menu with Auto and routes level selection', () => {
        const fake = createFakeController();
        const fixture = createControls(fake);
        const component = fixture.componentInstance;

        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            qualityLevels: true,
        });
        fake.state.set({
            ...createEmptyControlsState(),
            qualityLevels: [
                { id: 0, label: '1080p', selected: false },
                { id: 1, label: '720p', selected: false },
            ],
            qualityAutoEnabled: true,
        });
        fixture.detectChanges();

        const root = fixture.nativeElement as HTMLElement;
        const trigger = root.querySelector<HTMLButtonElement>(
            '[data-test-id="player-controls-settings-button"]'
        );
        expect(trigger).not.toBeNull();
        trigger?.click();
        fixture.detectChanges();
        expect(component.menus.settingsOpen()).toBe(true);

        const entries = Array.from(
            root.querySelectorAll<HTMLButtonElement>(
                '[data-test-id="player-settings-quality"] .player-settings__option'
            )
        );
        expect(entries.map((entry) => entry.textContent?.trim())).toEqual([
            'EMBEDDED_MPV.PLAYER.QUALITY_AUTO',
            '1080p',
            '720p',
        ]);
        expect(entries[0].getAttribute('aria-checked')).toBe('true');
        // The selected level carries the check icon (C82 C: drawn by svgIcon).
        expect(
            entries.map((entry) =>
                entry
                    .querySelector('mat-icon')
                    ?.getAttribute('data-mat-icon-name')
            )
        ).toEqual(['check', undefined, undefined]);

        entries[2].click();
        fixture.detectChanges();
        expect(fake.commands.setQualityLevel).toHaveBeenCalledWith(1);
        // The panel stays open so the next level can be compared in place.
        expect(component.menus.settingsOpen()).toBe(true);

        fake.state.set({
            ...createEmptyControlsState(),
            qualityLevels: [{ id: 0, label: '1080p', selected: false }],
        });
        fixture.detectChanges();
        expect(component.anyMenuOpen()).toBe(false);
        expect(
            root.querySelector(
                '[data-test-id="player-controls-settings-button"]'
            )
        ).toBeNull();
    });

    // C125: the recording status that used to sit beside the LIVE badge is
    // gone with the recorder; the badge itself stays.
    it('hides the scrub slider without hiding the live status', () => {
        const fake = createFakeController();
        const fixture = createControls(fake);
        fake.state.set({
            ...createEmptyControlsState(),
            isLive: true,
        });
        fixture.detectChanges();

        const root = fixture.nativeElement as HTMLElement;
        expect(
            root.querySelector('.player-controls__slider--timeline')
        ).toBeNull();
        expect(
            root.querySelector('.player-controls__live-badge')
        ).not.toBeNull();
        expect(
            root.querySelector('.player-controls__recording-status')
        ).toBeNull();
    });
});
