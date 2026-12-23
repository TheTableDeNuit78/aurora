package fr.aurora.telephone.decodertest;

import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlaybackException;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.ForwardingRenderer;
import androidx.media3.exoplayer.Renderer;

/**
 * The film's own subtitles, later or sooner than the film says: the player's panel, as on the PC (C291 b). Media3 has
 * no setting for it: its text is asked for another moment of the film than the one that plays. Read ahead with the
 * film, the next lines are there when they come sooner.
 */
@UnstableApi
final class ShiftedLines extends ForwardingRenderer {

    private static final int SHIFT = Renderer.MSG_CUSTOM_BASE + 1;
    /** What a subtitle is, its line, the next one: enough for it to be on at once. */
    private static final int READS_IN_PAUSE = 4;
    private long shiftUs;

    ShiftedLines(Renderer text) {
        super(text);
    }

    /** Heard on Media3's own thread, which then draws again, in pause too: the film is never asked for again. */
    static void shift(ExoPlayer player, double seconds) {
        for (int i = 0; i < player.getRendererCount(); i++) {
            Renderer one = player.getRenderer(i);
            if (one instanceof ShiftedLines) {
                player.createMessage(one).setType(SHIFT).setPayload(Math.round(seconds * 1_000_000)).send();
            }
        }
    }

    @Override
    public void handleMessage(int type, Object message) throws ExoPlaybackException {
        if (type == SHIFT && message != null) shiftUs = (Long) message;
        else super.handleMessage(type, message);
    }

    /**
     * Media3's text reads one thing at a time, and in pause it is asked once a second only (ExoPlayerImplInternal,
     * READY_MAXIMUM_INTERVAL_MS): a subtitle picked there would come a second later at least. It then reads on at once.
     */
    @Override
    public void render(long positionUs, long elapsedRealtimeUs) throws ExoPlaybackException {
        int reads = getState() == STATE_STARTED ? 1 : READS_IN_PAUSE;
        for (int i = 0; i < reads; i++) super.render(positionUs - shiftUs, elapsedRealtimeUs);
    }

    /**
     * All read, it never holds the end of the film back: Media3 tells its own text where the film ends, and does not
     * know it in here (RendererHolder.setCurrentStreamFinalInternal).
     */
    @Override
    public boolean isEnded() {
        return isCurrentStreamFinal() || super.isEnded();
    }
}
