import { TestBed } from '@angular/core/testing';
import { WEB_PLAYER_SHARED_CONTROLS } from '../player-controls';
import {
    cleanupSharedControlsTests,
    configureSharedControlsTests,
    renderSharedControlsDefaults,
    type SharedControlsFixture,
} from './html-video-player.component.shared-controls.spec-fixtures';

/**
 * 3R-TEL-LECTEUR-CAST-F5 (Hugo, 8 Dec 2026 at 14:35, on his Android phone:
 * « le bouton cast est toujours là je ne sais pas pourquoi »): Chrome lays
 * its own cast icon over any `<video>` without native controls while a Cast
 * device is around. Under the app's controls the `<video>` refuses remote
 * playback, so that icon never shows; the TV is « Envoyer à la télé ».
 *
 * jsdom lacks the Remote Playback API: the spec lends `HTMLMediaElement`
 * the IDL attribute Chrome has, which reflects `disableremoteplayback`.
 */
const REFLECTED = 'disableremoteplayback';

function lendRemotePlaybackAttribute(): PropertyDescriptor | undefined {
    const own = Object.getOwnPropertyDescriptor(
        HTMLMediaElement.prototype,
        'disableRemotePlayback'
    );
    Object.defineProperty(HTMLMediaElement.prototype, 'disableRemotePlayback', {
        configurable: true,
        enumerable: true,
        get(this: HTMLMediaElement): boolean {
            return this.hasAttribute(REFLECTED);
        },
        set(this: HTMLMediaElement, value: boolean) {
            this.toggleAttribute(REFLECTED, value);
        },
    });
    return own;
}

describe('HtmlVideoPlayerComponent remote playback', () => {
    let HtmlVideoPlayerComponent: typeof import('./html-video-player.component').HtmlVideoPlayerComponent;
    const fixtures: SharedControlsFixture[] = [];
    let ownDescriptor: PropertyDescriptor | undefined;

    beforeAll(async () => {
        ownDescriptor = lendRemotePlaybackAttribute();
        ({ HtmlVideoPlayerComponent } =
            await import('./html-video-player.component'));
    });

    afterAll(() => {
        if (ownDescriptor) {
            Object.defineProperty(
                HTMLMediaElement.prototype,
                'disableRemotePlayback',
                ownDescriptor
            );
        } else {
            delete (HTMLMediaElement.prototype as Partial<HTMLMediaElement>)
                .disableRemotePlayback;
        }
    });

    beforeEach(async () => {
        await configureSharedControlsTests(HtmlVideoPlayerComponent);
    });

    afterEach(() => {
        cleanupSharedControlsTests(fixtures);
    });

    function videoOf(fixture: SharedControlsFixture): HTMLVideoElement {
        const video = (fixture.nativeElement as HTMLElement).querySelector(
            'video'
        );
        if (!video) {
            throw new Error('no <video> rendered');
        }
        return video;
    }

    it('refuses remote playback under the app controls: no cast icon of Chrome on the picture', () => {
        const { fixture } = renderSharedControlsDefaults(
            HtmlVideoPlayerComponent,
            fixtures
        );

        const video = videoOf(fixture);

        expect(video.disableRemotePlayback).toBe(true);
        expect(video.controls).toBe(false);
    });

    it("leaves Chrome's own controls as they were (native controls setting)", () => {
        TestBed.overrideProvider(WEB_PLAYER_SHARED_CONTROLS, {
            useValue: false,
        });
        const { fixture } = renderSharedControlsDefaults(
            HtmlVideoPlayerComponent,
            fixtures
        );

        const video = videoOf(fixture);

        expect(video.controls).toBe(true);
        expect(video.disableRemotePlayback).toBe(false);
        expect(video.hasAttribute(REFLECTED)).toBe(false);
    });
});
