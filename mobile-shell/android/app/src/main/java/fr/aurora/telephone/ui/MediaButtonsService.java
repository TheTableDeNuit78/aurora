package fr.aurora.telephone.ui;

import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

/**
 * Keeps the buttons of {@link MediaButtons} alive outside the app. Not exported: a headset's button never
 * opens Aurora when it is closed.
 */
public final class MediaButtonsService extends MediaSessionService {
    @Override
    public MediaSession onGetSession(MediaSession.ControllerInfo controller) {
        return null; // no session yet: whoever asks is refused
    }
}
