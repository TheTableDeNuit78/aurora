import { InlinePlaybackPlayer } from '@iptvnator/playback/util';
import type { ChannelDrm } from '@iptvnator/shared/interfaces';
import { ShakaVideoSession } from '../shaka-engine/shaka-video-session';
import type { HtmlVideoMpegTsConfig } from './html-video-mpegts';

/**
 * The HTML5 player's Shaka engine for DASH (`.mpd`) streams, its session
 * created on first use. Kept out of `html-video-player.component.ts` (its 400
 * lines of `max-lines`).
 */
export class HtmlVideoShaka {
    private session: ShakaVideoSession | null = null;

    constructor(
        private readonly config: HtmlVideoMpegTsConfig,
        private readonly showCaptions: () => boolean,
        /** Its tracks go to our menus, before anything is loaded. */
        private readonly bind: (session: ShakaVideoSession) => void
    ) {}

    start(url: string, drm: ChannelDrm | undefined): void {
        this.session ??= new ShakaVideoSession({
            player: InlinePlaybackPlayer.Html5,
            emitPlaybackIssue: (issue) => this.config.emitPlaybackIssue(issue),
            showCaptions: () => this.showCaptions(),
        });
        const video = this.config.video();
        this.bind(this.session);
        this.session.start(video, url, drm);
        if (drm && !drm.supported) {
            // No source is loaded for unsupported DRM; reset the element so
            // the previous stream cannot resume playing underneath the
            // diagnostic banner.
            video.load();
        } else {
            this.config.play();
        }
    }

    stop(): void {
        this.session?.stop();
    }

    destroy(): void {
        this.session?.destroy();
        this.session = null;
    }
}
