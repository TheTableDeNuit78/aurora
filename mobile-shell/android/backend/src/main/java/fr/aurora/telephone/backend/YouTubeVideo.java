package fr.aurora.telephone.backend;

import java.io.IOException;
import java.io.InputStream;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;

/** What YouTube's own page of a video says of it; the frame of a page does not say why it is refused. */
public final class YouTubeVideo {
    private static final String SAID = "\"playabilityStatus\":{\"status\":\"";
    /**
     * Blocked in this country or everywhere, then removed or private. Any other (OK, an age to confirm, a
     * robot to rule out) is for YouTube to show.
     */
    private static final List<String> NOWHERE = Arrays.asList("UNPLAYABLE", "ERROR");

    private YouTubeVideo() {
    }

    /** True only when YouTube says it does not play this video here. */
    public static boolean playsNowhere(String status) {
        return NOWHERE.contains(status);
    }

    /**
     * Reads the page no further than its answer.
     *
     * @param until in {@link System#nanoTime()}: past it, nothing is known, and this throws.
     * @return what YouTube says of the video (« OK », « ERROR »…), empty when its page does not say.
     */
    public static String status(InputStream page, long until) throws IOException {
        StringBuilder text = new StringBuilder();
        byte[] piece = new byte[16 * 1024];
        int read;
        while ((read = page.read(piece)) != -1) {
            if (System.nanoTime() - until >= 0) throw new SocketTimeoutException();
            // One byte, one character: a letter cut between two pieces does not matter here.
            text.append(new String(piece, 0, read, StandardCharsets.ISO_8859_1));
            int said = text.indexOf(SAID);
            if (said < 0) {
                text.delete(0, Math.max(0, text.length() - SAID.length()));
                continue;
            }
            int from = said + SAID.length();
            int end = text.indexOf("\"", from);
            if (end >= 0) return text.substring(from, end);
        }
        return "";
    }
}
