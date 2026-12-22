import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import type {
    EmbeddedMpvSession,
    ResolvedPortalPlayback,
    SystemMediaKey,
} from '@iptvnator/shared/interfaces';
import { EmbeddedMpvOverlayVisibilityService } from './embedded-mpv-overlay-visibility.service';
import { EmbeddedMpvPlayerComponent } from './embedded-mpv-player.component';
import { EmbeddedMpvSessionController } from './embedded-mpv-session-controller';

// Idea 38, part B (CHOISIES.md:177-180): the old player took ⏯ ⏭ ⏮ from the
// system while mpv played (`media-keys.ts`). mpv draws outside the page, so
// the desktop takes the keys and the shared controls answer them.

const PLAYBACK: ResolvedPortalPlayback = {
    streamUrl: 'https://example.test/movie.mp4',
    title: 'Movie',
    contentInfo: {
        playlistId: 'playlist-1',
        contentXtreamId: 42,
        contentType: 'vod',
    },
};

const SESSION: EmbeddedMpvSession = {
    id: 'session-1',
    title: 'Movie',
    streamUrl: PLAYBACK.streamUrl,
    status: 'playing',
    positionSeconds: 30,
    durationSeconds: 120,
    volume: 1,
    audioTracks: [],
    selectedAudioTrackId: null,
    subtitleTracks: [],
    selectedSubtitleTrackId: null,
    playbackSpeed: 1,
    aspectOverride: 'no',
    recording: { active: false },
    startedAt: '2026-07-16T10:00:00Z',
    updatedAt: '2026-07-16T10:00:00Z',
};

class FakeMediaSession {
    metadata: unknown = null;
    setActionHandler(): void {
        // The page's own session: mpv plays nothing there.
    }
}

describe('EmbeddedMpvPlayerComponent — the media keys (idea 38, part B)', () => {
    const fixtures: ComponentFixture<EmbeddedMpvPlayerComponent>[] = [];
    const descriptors = new Map<string, PropertyDescriptor | undefined>();
    let holds: boolean[];
    let listener: ((key: SystemMediaKey) => void) | null;

    function replace(target: object, name: string, value: unknown): void {
        descriptors.set(name, Object.getOwnPropertyDescriptor(target, name));
        Object.defineProperty(target, name, { configurable: true, value });
    }

    beforeEach(async () => {
        localStorage.removeItem('volume');
        holds = [];
        listener = null;
        replace(navigator, 'mediaSession', new FakeMediaSession());
        await TestBed.configureTestingModule({
            imports: [EmbeddedMpvPlayerComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: EmbeddedMpvOverlayVisibilityService,
                    useValue: { overlayActive: signal(false) },
                },
            ],
        }).compileComponents();
    });

    afterEach(() => {
        for (const fixture of fixtures.splice(0)) {
            fixture.destroy();
        }
        for (const [name, descriptor] of descriptors) {
            const target = name === 'mediaSession' ? navigator : window;
            if (descriptor) {
                Object.defineProperty(target, name, descriptor);
            } else {
                Reflect.deleteProperty(target, name);
            }
        }
        descriptors.clear();
        jest.restoreAllMocks();
    });

    function render() {
        const fixture = TestBed.createComponent(EmbeddedMpvPlayerComponent);
        fixtures.push(fixture);
        fixture.componentRef.setInput('playback', PLAYBACK);
        fixture.componentRef.setInput('showControls', true);
        const controller = fixture.debugElement.injector.get(
            EmbeddedMpvSessionController
        );
        controller.support.set({
            supported: true,
            platform: 'win32',
            engine: 'frame-copy',
            capabilities: {
                subtitles: true,
                playbackSpeed: true,
                aspectOverride: true,
                screenshot: true,
                recording: true,
            },
        });
        // The desktop bridge comes once the player is built: its controller
        // reads the rest of the bridge in its constructor.
        controller.session.set({ ...SESSION, status: 'ended' });
        fixture.detectChanges();
        replace(window, 'electron', {
            holdMediaKeys: (held: boolean) => {
                holds.push(held);
                return Promise.resolve();
            },
            onMediaKey: (callback: (key: SystemMediaKey) => void) => {
                listener = callback;
                return () => {
                    listener = null;
                };
            },
        });
        controller.session.set({ ...SESSION });
        fixture.detectChanges();
        fixture.detectChanges();
        return { fixture, controller };
    }

    it('takes the keys while mpv plays, and ⏯ pauses it through the shared controls', () => {
        const { controller } = render();
        const togglePaused = jest
            .spyOn(controller, 'togglePaused')
            .mockResolvedValue(undefined);

        expect(holds).toEqual([true]);
        listener?.('playpause');

        expect(togglePaused).toHaveBeenCalledTimes(1);
    });

    it('gives them back when the film ends and when the player closes', () => {
        const { fixture, controller } = render();

        controller.session.set({ ...SESSION, status: 'ended' });
        fixture.detectChanges();
        expect(holds).toEqual([true, false]);
        expect(listener).toBeNull();

        controller.session.set({ ...SESSION, status: 'paused' });
        fixture.detectChanges();
        fixture.destroy();
        expect(holds).toEqual([true, false, true, false]);
    });
});
