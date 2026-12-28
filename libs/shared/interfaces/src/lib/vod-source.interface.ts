/**
 * VOD multi-source: the same movie found across several imported playlists.
 *
 * The central rule of this feature is that the UI must never present a guess
 * as a fact. Every metadata field therefore carries WHERE its value came from,
 * and consumers branch on that provenance instead of on the value alone.
 */

/**
 * Where a metadata value came from, in descending order of trust.
 *
 * - `api`    the provider stated it (Xtream `get_vod_info`) — a fact
 * - `parsed` inferred from the title/filename by regex — a guess
 * - `probe`  observed by contacting the stream — a fact
 *
 * v1 only ever produces `probe` for reachability and latency: reading real
 * codecs would need ffprobe, which this app does not ship.
 */
export type VodSourceProvenance = 'api' | 'parsed' | 'probe';

/**
 * A metadata value tagged with its origin. Absent (`undefined`) means "we do
 * not know" — which the UI renders as no tag at all, never as a blank or a
 * placeholder value.
 */
export interface VodSourceField<T = string> {
    value: T;
    provenance: VodSourceProvenance;
}

/** How confidently this source was matched to the movie being viewed. */
export type VodSourceMatchConfidence = 'exact' | 'fuzzy';

/** How the whole source list was matched — drives the popover header text. */
export type VodSourceMatchKind = 'tmdb' | 'title-year';

export type VodSourcePortalType = 'xtream' | 'stalker' | 'm3u';

/** Outcome of an on-demand availability probe. */
export type VodSourceProbeStatus =
    | 'idle'
    | 'probing'
    /** Reachable: HEAD (or the Range-GET fallback) returned a success status */
    | 'ok'
    /** Contacted and refused: a definite non-success HTTP status */
    | 'fail'
    /**
     * Could not be checked — request blocked by policy, timed out, or the
     * runtime has no probe capability. Deliberately distinct from `fail`: an
     * unchecked source must never be displayed as offline.
     */
    | 'unknown';

/**
 * Playback headers a playlist requires, carried into the probe.
 *
 * A panel configured to demand its own User-Agent, Referer or Origin answers
 * 401/403 without them, and calling a stream that plays fine "unavailable" is
 * exactly the confident lie this feature refuses to tell.
 */
export interface StreamProbeHeaders {
    userAgent?: string | null;
    referer?: string | null;
    origin?: string | null;
}

/** What a probe reads beyond the status line. */
export interface StreamProbeOptions {
    /**
     * Read the first chunk of a 2xx ranged GET to tell an empty body (C72 A,
     * « muet »). Off by default: other callers answer at the headers.
     */
    detectEmptyBody?: boolean;
}

/**
 * A film or an episode whose sound Chromium cannot decode (AC-3, E-AC-3,
 * DTS), handed to the main process, which streams it back with the sound
 * re-encoded to AAC (Hugo, 17 Nov 2026 at 20:33).
 */
export interface AudioRelayOpenPayload extends StreamProbeHeaders {
    url: string;
    /**
     * C367 C: the player saw the film arrive without a single frame decoded
     * (an H.264 Baseline picture Chromium's D3D11 decoder never gives back):
     * the relay converts the picture to H.264 Main too. Absent: copied.
     * With `live`, a channel in MPEG-2, which no engine of the page reads.
     */
    convertVideo?: boolean;
    /**
     * 3R-DBZ-NAL-3-OCTETS: the provider's scan announces an H.264 picture
     * with 3-byte NAL lengths, which Chromium never decodes: the relay
     * copies it re-wrapped with 4-byte ones. Absent: copied as it is.
     */
    rewrapVideo?: boolean;
    /**
     * DEFAUT-CHAINE-SON-AC3-F7: a channel, read from now on and given back
     * as MPEG-TS. Opened without being listed: that would take a second
     * connection of the account. Absent: a film.
     */
    live?: boolean;
    /**
     * 5-REPRISE-RELAYEE-PISTES-RELUES-F4: the second a resume starts at.
     * Relayed before, the film opens from what the PC kept of it, its
     * provider asked for that second alone. Absent: the film is listed first.
     */
    startSeconds?: number;
}

export type AudioRelayOpenResult =
    | {
          ok: true;
          token: string;
          /** Loopback URL; `?start=<seconds>` starts the relay there. */
          url: string;
          /**
           * Opened from what the PC kept of the film: its provider was asked
           * nothing yet. A start that fails is opened once more without
           * `startSeconds`, the film listed again.
           */
          fromKept?: true;
          /**
           * The film's length as the relay's listing read it, in seconds,
           * when it read one: a relay opened before the file ever loaded
           * (C329 a, the sound the provider announces) has no other.
           */
          durationSeconds?: number;
          /**
           * C416 A: the film's sound tracks as the listing read them, when it
           * read more than one — the phone's browser lists none of its own.
           */
          audioTracks?: AudioRelayAudioTrack[];
          /**
           * 5-FILM-SON-RETENU-APRES-FERMETURE: every sound's codec (`ac3`…),
           * in the file's order, when the listing read one: the film's resume
           * row keeps the one that sends it here, the provider naming none.
           */
          audioCodecs?: string[];
          /**
           * 3R-TEL-SOUS-TITRES-EMBLEE-F5: its text subtitle tracks, when the
           * listing read the film — a relay closed before its stream (C423 B)
           * leaves ⚙ nothing to ask again.
           */
          subtitleTracks?: AudioRelaySubtitleTrack[];
          /** As {@link AudioRelayFilmTracks.pictureSubtitlesOnly}. */
          pictureSubtitlesOnly?: true;
      }
    | {
          ok: false;
          /**
           * `unavailable`: no ffmpeg in this build; `no-audio`: a silent
           * film, nothing to give; `unsupported-video`: a picture the
           * relay's MP4 cannot carry (VP8…). The film plays as it is.
           */
          reason:
              'invalid-url' | 'unavailable' | 'no-audio' | 'unsupported-video';
      };

/**
 * A subtitle track inside a relayed film (C291 b, Hugo, 3 Dec 2026 at
 * 01:10: « pareil pour les sous titres »). Chromium shows none of a file's
 * own subtitles; the relay's ffmpeg writes the text ones out as WebVTT on the
 * same connection as the picture, and copies a Blu-ray's or a DVD's, which are
 * pictures (idea 17). A TV's or a DivX's are left out.
 */
export interface AudioRelaySubtitleTrack {
    /** Its place among the film's subtitle tracks (`-map 0:s:<index>`). */
    index: number;
    /** The language as the file names it (`fre`, `eng`), or '' when none. */
    language: string;
    /** The track's own title (`SDH`, `Forced`), or '' when none. */
    title: string;
    /** Its lines are pictures, not text; absent: text. */
    picture?: AudioRelayPictureSubtitles;
}

/** A Blu-ray's subtitles (PGS) or a DVD's (VobSub): two ways to write one. */
export type AudioRelayPictureSubtitles = 'bluray' | 'dvd';

/**
 * A sound track inside a film the PC's relay reads (C416 A — Hugo, 8 Dec 2026
 * at 22:42: « je peux toujours pas change l'audio de langue sur telephone? »).
 * The phone's browser lists none of a file's tracks: it asks the PC, whose
 * relay then gives it this one track only.
 */
export interface AudioRelayAudioTrack {
    /** Its place among the film's sound tracks (`-map 0:a:<index>`). */
    index: number;
    /** The language as the file names it (`fre`, `eng`), or '' when none. */
    language: string;
    /** The track's own title (`VFF`, `Commentaires`), or '' when none. */
    title: string;
}

/** What the PC's listing read of a film, without opening a relay (C416 A). */
export interface AudioRelayFilmTracks {
    /** Every sound track, in the file's order; empty when it read none. */
    audioTracks: AudioRelayAudioTrack[];
    /**
     * 3R-TEL-SOUS-TITRES-EMBLEE-F5: its text subtitle tracks, by the same
     * reading — the phone's ⚙ lists them before any relay. Absent: unread.
     */
    subtitleTracks?: AudioRelaySubtitleTrack[];
    /**
     * 3R-MENU-SOUS-TITRES-EN-IMAGE-DIT-AUCUN-F4: no subtitle to show, but
     * picture ones that cannot be (DVB, DivX) — ⚙ says so, instead of « no
     * subtitles ».
     */
    pictureSubtitlesOnly?: true;
}

/** One subtitle line, on the FILM's clock: seconds from the film's start. */
export interface AudioRelaySubtitleCue {
    /** The `index` of its {@link AudioRelaySubtitleTrack}. */
    track: number;
    startSeconds: number;
    endSeconds: number;
    /** '' for a picture. */
    text: string;
    /**
     * Idea 17: the line is this picture. Sent again with the same `id`, only
     * its end changed: a Blu-ray tells it with the next subtitle.
     */
    picture?: AudioRelaySubtitlePicture;
}

/**
 * A subtitle that is a picture: its PNG is at
 * `<the relay's url>/subtitle/<id>.png`, and goes on the film at `x`, `y`
 * of a plane of `planeWidth` × `planeHeight` (1920 × 1080, 720 × 576…).
 */
export interface AudioRelaySubtitlePicture {
    id: number;
    planeWidth: number;
    planeHeight: number;
    x: number;
    y: number;
    width: number;
    height: number;
}

/** What the relay read of the film's subtitles since `after`. */
export interface AudioRelaySubtitlesUpdate {
    /** Null while they are not known yet (the track listing has not run). */
    tracks: AudioRelaySubtitleTrack[] | null;
    /** As {@link AudioRelayFilmTracks.pictureSubtitlesOnly}. */
    pictureSubtitlesOnly?: true;
    /** The lines received since `after`, in the order they came. */
    cues: AudioRelaySubtitleCue[];
    /** To pass back as `after` on the next read. */
    next: number;
}

export interface VodSourceProbeResult {
    status: VodSourceProbeStatus;
    /** HTTP status when one was actually received; 0 when none was. */
    httpStatus?: number;
    /** Round-trip time in milliseconds, when the request completed. */
    latencyMs?: number;
    /** ISO timestamp of the check, for the "checked yesterday" tag. */
    probedAt?: string;
    /** A 2xx ranged GET whose body ended before a byte (C72 A, « muet »). */
    emptyBody?: boolean;
    /**
     * With « unknown » only: the server let no connection in
     * (3R-PC-REPRENDRE-CONTENEUR-F5) — the provider is down, not the title.
     */
    unreachable?: true;
    /**
     * With « unknown » only: the server answers nothing without opening the
     * film, and it was not opened — a place of its account is in use, or not
     * given back yet (DEFAUT-VERIFIER-VERSIONS-PREND-LA-PLACE-F1).
     */
    placeTaken?: true;
}

/**
 * A raw discovery hit, exactly as the database returns it.
 *
 * Deliberately narrow: it is what the `content` table can prove, and nothing
 * more. Notably it carries no container, codec or audio, because those columns
 * do not exist — learning them costs a live request to the foreign portal.
 */
export interface VodSourceCandidateRow {
    playlistId: string;
    playlistName: string;
    categoryId: number;
    xtreamId: number;
    title: string;
    posterUrl: string | null;
    matchConfidence: VodSourceMatchConfidence;
    year: number | null;
    /**
     * Names of every visible category this stream sits in within its
     * playlist. Carried so the renderer can read a language prefix off them
     * ("EN | Netflix") when the stream title itself states none.
     */
    categoryNames?: string[];
}

/**
 * A candidate source as it comes out of discovery: enough to render a row and
 * to resolve a stream URL later, but NOT yet playable. Resolving the URL costs
 * a live request against the foreign playlist, so it is deferred until the
 * user actually asks for this source.
 */
export interface VodSourceCandidate {
    /** Stable within a session: `${playlistId}:${portalType}:${contentId}` */
    id: string;
    playlistId: string;
    playlistName: string;
    portalType: VodSourcePortalType;
    /** Provider-side id of the item (Xtream `stream_id`). */
    contentId: number;
    /** The provider's own title, unnormalized — shown for fuzzy matches. */
    rawTitle: string;
    matchConfidence: VodSourceMatchConfidence;
    /** Release year when known, for disambiguating fuzzy matches. */
    year?: number | null;
    posterUrl?: string | null;

    quality?: VodSourceField;
    codec?: VodSourceField;
    container?: VodSourceField;
    /**
     * The audio track as a LABEL, whatever kind the source could supply: a
     * dub marker guessed from the title, or the codec the provider stated.
     * Display only — the two are not comparable with each other.
     */
    audio?: VodSourceField;
    /**
     * The spoken language, when the provider names one.
     *
     * Kept apart from `audio` because that field holds a codec whenever the
     * fact came from the API, and a codec says nothing about which dub this
     * is: AAC and AC3 can carry the same language, and two AC3 tracks can
     * carry different ones. This is the only field allowed to answer "would
     * the dub change".
     */
    audioLanguage?: VodSourceField;
    /**
     * Language read off the stream's category names ("EN | Netflix"), when
     * every prefixed category agrees (`unambiguousCategoryLanguage`). A
     * guess by nature — it stands in for a missing title prefix in the
     * browse filter and chips, and is never read by ranking, failover or
     * the dub warning (`factualOnly` and `audioDiffersFactually` cannot
     * reach it).
     */
    categoryLanguage?: string | null;

    /** ISO timestamp of the last failed playback attempt, if any. */
    lastFailedAt?: string;
}

/**
 * A candidate plus the live session state the UI needs to render it.
 */
export interface VodSourceDescriptor extends VodSourceCandidate {
    isActive: boolean;
    isPinned: boolean;
    /** Already attempted this session — failover must not retry it. */
    isTried: boolean;
    probe: VodSourceProbeResult;
}

/**
 * A user's per-movie choice of preferred source.
 *
 * Keyed by `matchKey` (see `vod-source-match-key.util.ts`) rather than by a
 * provider id, because the whole point is that this movie exists under
 * different ids in different portals.
 */
export interface VodSourcePin {
    matchKey: string;
    playlistId: string;
    contentId: number;
    portalType: VodSourcePortalType;
    updatedAt?: string;
}
