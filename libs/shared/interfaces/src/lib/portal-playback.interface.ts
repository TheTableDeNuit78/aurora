import { ChannelDrm } from './channel-drm.interface';
import { PlaybackPositionData } from './playback-position.interface';

export interface PlayerContentInfo extends Omit<
    PlaybackPositionData,
    'positionSeconds' | 'durationSeconds' | 'updatedAt'
> {
    playlistId: string;
}

export interface ResolvedPortalPlayback {
    streamUrl: string;
    /** Source-owner supplied, advertised TS alternative for Xtream live Auto only. */
    liveAutoTsUrl?: string;
    title: string;
    thumbnail?: string | null;
    isLive?: boolean;
    startTime?: number;
    contentInfo?: PlayerContentInfo;
    /**
     * Another copy of the title gives the file, on this account or another:
     * its own numbers there. `contentInfo` stays the title he opened, whose
     * place and history are written.
     */
    readFrom?: PlayerContentInfo;
    headers?: Record<string, string>;
    userAgent?: string;
    referer?: string;
    origin?: string;
    drm?: ChannelDrm;
    /**
     * The sound the provider announces for this film or episode (`eac3`,
     * `ac3`, `aac`…), when it says one: a sound the browser drops goes to
     * the sound relay before the file loads (C329 a).
     */
    audioCodec?: string;
    /**
     * 3R-DBZ-NAL-3-OCTETS: the byte length of the NAL unit sizes of an
     * H.264 picture, as the provider's scan gives it (`nal_length_size`);
     * 3, which Chromium never decodes, sends the film to the relay before
     * the file loads, its picture re-wrapped.
     */
    videoNalLengthSize?: number;
    /**
     * The film's or episode's length measured at a viewing before — the
     * saved position's: the sound relay takes it when neither the element
     * nor its probe gives one (3R-REPRISE-BANDEAU-ABSENT).
     */
    knownDurationSeconds?: number;
    /**
     * Idea 130: the downloaded file `streamUrl` reads (`local-film.server.ts`):
     * nothing is asked of the provider, and a file this player cannot read
     * opens in the system's. A file of « Mes fichiers » gives its number
     * (`pcLibraryLocalFile`), never its path.
     */
    localFile?: string;
    /**
     * Idea 174: the title's sheet in the catalogue, for a film that plays on a
     * page only this device has (Downloads): the device that takes it goes on
     * there. Null: it has none, the film is not offered.
     */
    sheetUrl?: string | null;
}
