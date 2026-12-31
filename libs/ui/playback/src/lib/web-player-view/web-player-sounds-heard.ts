import {
    DestroyRef,
    Injectable,
    InjectionToken,
    type Provider,
    type Signal,
    type Type,
    forwardRef,
    inject,
    untracked,
} from '@angular/core';
import { announceContentLanguageChange } from '@iptvnator/services';
import type {
    ElectronBridgeApi,
    ResolvedPortalPlayback,
    SoundTracksOfTitle,
} from '@iptvnator/shared/interfaces';
import {
    PLAYER_SOUNDS_HEARD,
    type PlayerSoundsHeard,
    type SoundsHeardListener,
} from '../player-controls';

/** What it reads of the player view. */
export interface SoundsHeardSource {
    readonly playback: Signal<ResolvedPortalPlayback | null>;
}

const SOUNDS_HEARD_SOURCE = new InjectionToken<SoundsHeardSource>(
    'SOUNDS_HEARD_SOURCE'
);

type SoundsBridge = Pick<ElectronBridgeApi, 'dbNoteSoundTracks'>;

/** The film, or the series of the episode; `null` for anything else. */
function titleOf(
    playback: ResolvedPortalPlayback | null
): Pick<SoundTracksOfTitle, 'playlistId' | 'type' | 'xtreamId'> | null {
    // The sounds are the file's: another copy's own, when it gives it.
    const info = playback?.readFrom ?? playback?.contentInfo;
    if (!info?.playlistId || playback?.isLive) return null;
    const { playlistId } = info;
    const type = info.contentType === 'vod' ? 'movie' : 'series';
    const xtreamId = Number(
        type === 'movie' ? info.contentXtreamId : info.seriesXtreamId
    );
    return Number.isSafeInteger(xtreamId) && xtreamId > 0
        ? { playlistId, type, xtreamId }
        : null;
}

/**
 * The sounds of the film or episode that plays, told to the database (Hugo,
 * 20 Dec 2026 at 01:25): a title of another language heard in French goes
 * with the French ones, without one more request to the provider. The lists
 * follow when the player closes, never under a film that plays: the file
 * just played needs no second look.
 */
@Injectable()
export class WebPlayerSoundsHeard implements PlayerSoundsHeard {
    private readonly view = inject(SOUNDS_HEARD_SOURCE, { optional: true });
    private shownChanged = false;
    private told: Promise<void> = Promise.resolve();

    constructor() {
        inject(DestroyRef).onDestroy(() => {
            void this.told.then(() => {
                if (this.shownChanged) announceContentLanguageChange();
            });
        });
    }

    begin(): SoundsHeardListener | null {
        const bridge = (window as { electron?: SoundsBridge }).electron;
        // The one these controls play: the next has its own controls.
        const title = titleOf(untracked(() => this.view?.playback() ?? null));
        if (!title || !bridge?.dbNoteSoundTracks) return null;
        return (sounds) => {
            const tracks = sounds.map(({ language, label }) => ({
                language,
                title: label,
            }));
            const note = bridge.dbNoteSoundTracks?.({
                ...title,
                tracks,
                complete: false,
            });
            this.told = this.told
                .then(() => note)
                .then(
                    (changed) => {
                        this.shownChanged ||= changed === true;
                    },
                    () => {
                        // Unwritten: the next play tells it again.
                    }
                );
        };
    }
}

/** One per player view, for every engine it mounts. */
export function provideWebPlayerSoundsHeard(
    view: () => Type<SoundsHeardSource>
): Provider[] {
    return [
        { provide: SOUNDS_HEARD_SOURCE, useExisting: forwardRef(view) },
        WebPlayerSoundsHeard,
        { provide: PLAYER_SOUNDS_HEARD, useExisting: WebPlayerSoundsHeard },
    ];
}
