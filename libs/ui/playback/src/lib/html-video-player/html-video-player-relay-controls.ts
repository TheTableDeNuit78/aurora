import type { WebVideoSourceControlsBridgeConfig } from '../web-video-support/web-video-source-controls.bridge';
import type { HtmlVideoAudioRelay } from './html-video-audio-relay';

/** What the shared controls read of the audio relay. */
export type HtmlVideoRelayControls = Pick<
    WebVideoSourceControlsBridgeConfig,
    'timeline' | 'filmSubtitles' | 'filmAudio'
>;

/**
 * The player's audio relay, as its shared controls reach it: the timeline
 * of a relayed film, the subtitles inside it, and its sounds on the phone.
 * Kept out of `html-video-player.component.ts`, near the 400 lines of
 * `max-lines` (C416 A). `relay` makes the relay; `existing` only reads it.
 */
export function htmlVideoRelayControls(
    relay: () => HtmlVideoAudioRelay,
    existing: () => HtmlVideoAudioRelay | null,
    announceJump: () => void
): HtmlVideoRelayControls {
    return {
        timeline: () => {
            const active = relay();
            const timeline = active.timeline();
            return timeline
                ? {
                      ...timeline,
                      // 3R-SAUT-RELAIS-FERME-AUSSITOT: heard now.
                      seek: (seconds: number, pointed?: boolean) =>
                          active.seek(seconds, undefined, pointed) &&
                          announceJump(),
                      restarting: active.stream.restarting(),
                      restartPlays: active.stream.restartPlays(),
                      toggleRestartPlay: () =>
                          active.stream.toggleRestartPlay(),
                  }
                : null;
        },
        // C301 step 2: a film played as it is, its subtitles asked.
        // C291 b: they follow the panel's subtitle delay. The relay is there
        // from ngOnInit on, before any delay is set.
        filmSubtitles: {
            state: () => existing()?.filmSubtitlesState() ?? null,
            load: () => relay().relayForSubtitles(),
            setDelay: (seconds) => existing()?.setFilmSubtitleDelay(seconds),
            setDialogueOnly: (on) =>
                existing()?.filmSubtitles.setDialogueOnly(on),
            isShowing: () => existing()?.isFilmSubtitleShowing() === true,
            // 3R-TEL-SOUS-TITRES-EMBLEE-F5: ⚙'s lines before the relay.
            lines: () => existing()?.filmAudio.subtitleLines() ?? [],
            choose: (index) => relay().relayForSubtitles(index),
        },
        // C416 A: the phone's « Language », read by the PC.
        filmAudio: {
            tracks: () => existing()?.filmAudio.menu() ?? [],
            select: (id) => relay().filmAudio.select(id),
            list: () => relay().filmAudio.list(),
        },
    };
}
