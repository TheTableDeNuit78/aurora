/**
 * Playback position data for resume functionality
 */
export interface PlaybackPositionData {
    contentXtreamId: number;
    contentType: 'vod' | 'episode';
    seriesXtreamId?: number;
    seasonNumber?: number;
    episodeNumber?: number;
    positionSeconds: number;
    durationSeconds?: number;
    /**
     * 5-FILM-SON-RETENU-APRES-FERMETURE: the sound the PC's relay read in the
     * file (`ac3`…), for a film whose provider announces none: resumed
     * another day, it goes to the relay before it loads. A position without
     * one keeps the row's.
     */
    audioCodec?: string | null;
    playlistId?: string;
    updatedAt?: string;
    sessionId?: string;
    activitySessionId?: string;
    activityTitle?: string;
    activityAction?: 'mark-watched';
    activityIdentity?: import('./activity-sync/activity-sync.contract').ActivityContentIdentity;
    watched?: boolean;
}
