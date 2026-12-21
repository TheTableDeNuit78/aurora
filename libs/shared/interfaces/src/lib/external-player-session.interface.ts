import { PlayerContentInfo } from './portal-playback.interface';

/**
 * A session of an external player. MPV and VLC left the app, so none exists
 * any more: this is what the TV send (on hold) still reads of one.
 */
export interface ExternalPlayerSession {
    status: 'launching' | 'opened' | 'playing' | 'error' | 'closed';
    contentInfo?: PlayerContentInfo;
    /** Absent: this session cannot be closed. */
    canClose?: boolean;
}
