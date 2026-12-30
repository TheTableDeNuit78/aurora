import { getPlaybackMediaExtensionFromUrl } from './playback-media-extension.util';

/**
 * DASH (`.mpd`) detection for M3U channels: the HTML5 player hands them to
 * Shaka, which takes the KODIPROP ClearKey configuration.
 *
 * Uses the same normalized extension detection as the player engines, so
 * routing and engine selection always agree (`stream.MPD`, `?format=mpd`,
 * `?ext=mpd` and friends included).
 */
export const isDashStreamUrl = (url: string | undefined): boolean =>
    !!url && getPlaybackMediaExtensionFromUrl(url) === 'mpd';
