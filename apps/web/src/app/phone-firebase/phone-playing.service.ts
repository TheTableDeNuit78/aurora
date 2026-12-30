import {
    effect,
    inject,
    Injectable,
    Injector,
    untracked,
    type EnvironmentInjector,
} from '@angular/core';
import {
    LIVE_PC_FILM_EVENT,
    PlaylistsService,
    type LiveElsewhere,
} from '@iptvnator/services';
import {
    FirebaseRestClient,
    FirebaseStreamClient,
    type LiveHeard,
    type LiveSaid,
} from '@iptvnator/shared/firebase-backup';
import { PhoneLive } from '@iptvnator/shared/firebase-backup/phone';
import {
    AURORA_PLAYING_MAX_STOPPED,
    AURORA_PLAYING_STOPPED_MS,
    parseAuroraElsewhereStops,
    parseAuroraPlayingUrls,
    type PhoneAppFilm,
    type Playlist,
} from '@iptvnator/shared/interfaces';
import {
    withFilmAccount,
    type AuroraPlayingFilm,
} from '@iptvnator/shared/interfaces/aurora-playing-film';
import type { PlayingStreamsService } from '@iptvnator/ui/playback/playing-streams';
import { firstValueFrom } from 'rxjs';
import { PhoneFirebaseService } from './phone-firebase.service';
import { gesturesOwner } from './phone-gestures';
import { accountMark, readHeardPlaces } from './phone-heard-places';
import { phoneDeviceId } from './phone-outgoing';

const all = <T>(
    devices: readonly LiveHeard[],
    of: (device: LiveHeard) => readonly T[]
): T[] => ([] as T[]).concat(...devices.map((device) => [...of(device)]));

/** What this phone says of itself. */
const saidBy = (streams: PlayingStreamsService): LiveSaid => ({
    pc: false,
    // A film on the phone itself takes no place, and stays its own.
    playing: parseAuroraPlayingUrls(streams.playingNow()),
    without: parseAuroraPlayingUrls(streams.withoutPlaceNow()),
    stopped: parseAuroraElsewhereStops(
        streams
            .stopsWithin(AURORA_PLAYING_STOPPED_MS, Date.now())
            .slice(-AURORA_PLAYING_MAX_STOPPED)
    ),
    losses: [],
    seen: streams.othersSeen.seenHere(),
    film: streams.filmNow(),
});

/**
 * What Hugo plays on this phone, told to his PCs by his Firebase backup, and
 * what they play, asked right before « Compte plein » would show (the mobile
 * app, 5.1): the phone's app goes by no PC's server
 * (`aurora-playing-report.ts` is the page's a PC serves). Not connected:
 * nothing is told, and the sheet knows this phone alone, as before. And the
 * film one of them plays, for the Home's « Continuer ici » (idea 174).
 *
 * Loaded a few seconds after the start (`phone-heard-start`), or with the
 * first question: by {@link phonePlaying} alone.
 */
@Injectable({ providedIn: 'root' })
export class PhonePlayingService {
    private readonly firebase = inject(PhoneFirebaseService);
    private readonly injector = inject(Injector);
    private streams: PlayingStreamsService | null = null;
    private live: { readonly owner: string; readonly it: PhoneLive } | null =
        null;
    /** The PC whose film the Home shows, by its name in the backup. */
    private filmPc: string | null = null;
    /** When it is asked again. */
    private again: ReturnType<typeof setTimeout> | undefined;

    /** What the app's players read, from now on. */
    follow(streams: PlayingStreamsService): this {
        if (this.streams) return this;
        this.streams = streams;
        effect(
            () => {
                for (const said of [
                    this.firebase.connected,
                    streams.playingNow,
                    streams.withoutPlaceNow,
                    streams.stopsSoFar,
                    streams.filmNow,
                    streams.othersSeen.seenHere,
                ])
                    said();
                untracked(() => this.current()?.changed());
            },
            { injector: this.injector }
        );
        return this;
    }

    /** The app goes behind: the page stays awake until it is said. */
    async leave(): Promise<void> {
        await this.current()?.flush();
    }

    /** `LIVE_ELSEWHERE`. */
    async ask(): Promise<LiveElsewhere | null> {
        await this.firebase.woken;
        const heard = await this.current()?.read();
        if (!heard) return null;
        const pcs = heard.filter(({ pc }) => pc);
        return {
            pcPlaying: all(pcs, ({ playing }) => playing),
            pcLost: all(pcs, ({ losses }) => losses),
            stopped: all(heard, ({ stopped }) => stopped),
            seen: all(heard, ({ seen }) => seen),
        };
    }

    /** `LIVE_PC_FILM`. */
    async pcFilm(): Promise<AuroraPlayingFilm | null> {
        await this.firebase.woken;
        const heard = (await this.current()?.read()) ?? [];
        // Of two PCs, the last one heard.
        const [pc] = heard
            .filter((one) => one.pc && one.film !== null)
            .sort((a, b) => b.playsUntil - a.playsUntil);
        clearTimeout(this.again);
        this.filmPc = pc?.device ?? null;
        if (pc === undefined) return null;
        // Cut without a word, it plays no more from then on.
        this.again = setTimeout(
            () => window.dispatchEvent(new Event(LIVE_PC_FILM_EVENT)),
            pc.playsUntil - Date.now()
        );
        return pc.film;
    }

    /** `LIVE_PC_FILM`: closed over there, its account by its id here. */
    async takePcFilm(): Promise<PhoneAppFilm | null> {
        const live = this.current();
        if (this.filmPc === null || live === null) return null;
        const film = await live.takeFilm(this.filmPc);
        return (
            film &&
            withFilmAccount(film, await this.accountHere(film.playlistId))
        );
    }

    /** Typed on this phone, an account has another id than on his PCs. */
    private async accountHere(id: string): Promise<string> {
        const { connection } = this.firebase;
        const accounts = (await firstValueFrom(
            this.injector.get(PlaylistsService).getAllPlaylists()
        )) as readonly Playlist[];
        if (connection === null || accounts.some(({ _id }) => _id === id))
            return id;
        const { ids } = readHeardPlaces(connection.session.uid);
        const here = accounts.find((account) => {
            const mark = accountMark(account);
            return mark !== null && ids[mark]?.includes(id);
        });
        return here?._id ?? id;
    }

    /** By the backup he is connected to; `null`: none. */
    private current(): PhoneLive | null {
        const { firebase, streams } = this;
        const project = firebase.project();
        const owner = firebase.connected() ? gesturesOwner(project) : null;
        if (this.live?.owner === owner) return this.live?.it ?? null;
        this.live?.it.stop();
        this.live = null;
        if (owner === null || !streams) return null;
        const it: PhoneLive = new PhoneLive({
            client: new FirebaseRestClient(project),
            streams: new FirebaseStreamClient(project),
            connection: () =>
                this.live?.it === it ? firebase.connection : null,
            onSession: (session) => firebase.keepSession(session),
            deviceId: phoneDeviceId,
            said: () => saidBy(streams),
        });
        this.live = { owner, it };
        return it;
    }
}

/**
 * With the streams of the app's players: `main.ts` loads that library late, so
 * nothing in this app may import it at once (Nx's rule on lazy libraries).
 */
export async function phonePlaying(
    injector: EnvironmentInjector
): Promise<PhonePlayingService> {
    const { PlayingStreamsService } =
        await import('@iptvnator/ui/playback/playing-streams');
    return injector
        .get(PhonePlayingService)
        .follow(injector.get(PlayingStreamsService));
}
