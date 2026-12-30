package fr.aurora.telephone.backend;

import static fr.aurora.telephone.backend.TestMain.assertEquals;
import static fr.aurora.telephone.backend.TestMain.assertTrue;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;

/** YouTube's own page of a video: played here, or nowhere. */
public class YouTubeVideoTest {
    private static final long LATER = System.nanoTime() + 60_000_000_000L;

    /** As YouTube writes it (23 Dec. 2026), its reason in the phone's language. */
    private static byte[] page(String status) {
        String said = "\"playabilityStatus\":{\"status\":\"" + status + "\",\"reason\":\"Vidéo non disponible\"}";
        return ("<script>var ytInitialPlayerResponse = {\"responseContext\":{}," + said + ",\"videoDetails\":{}};</script>")
            .getBytes(StandardCharsets.UTF_8);
    }

    /** The network gives a page in pieces of any size. */
    private static InputStream inPieces(byte[] page, int size) {
        return new ByteArrayInputStream(page) {
            @Override
            public synchronized int read(byte[] into, int offset, int length) {
                return super.read(into, offset, Math.min(length, size));
            }
        };
    }

    public void testBlockedOrRemovedPlaysNowhere() throws IOException {
        for (String status : new String[] {"UNPLAYABLE", "ERROR"}) {
            for (int size : new int[] {1, 7, 40, 16 * 1024}) {
                assertTrue(status + " by " + size, YouTubeVideo.playsNowhere(YouTubeVideo.status(inPieces(page(status), size), LATER)));
            }
        }
    }

    public void testAnyOtherAnswerIsForYouTubeToShow() throws IOException {
        for (String status : new String[] {"OK", "LOGIN_REQUIRED", "LIVE_STREAM_OFFLINE", ""}) {
            String said = YouTubeVideo.status(inPieces(page(status), 7), LATER);
            assertEquals("said", status, said);
            assertTrue(status, !YouTubeVideo.playsNowhere(said));
        }
    }

    public void testAPageThatDoesNotSayDecidesNothing() throws IOException {
        for (String other : new String[] {"", "<html>Avant d'accéder à YouTube</html>", "\"playabilityStatus\":{\"status\":\"UNPLAY"}) {
            InputStream page = new ByteArrayInputStream(other.getBytes(StandardCharsets.UTF_8));
            String said = YouTubeVideo.status(page, LATER);
            assertEquals(other, "", said);
            assertTrue(other, !YouTubeVideo.playsNowhere(said));
        }
        InputStream late = new ByteArrayInputStream(page("UNPLAYABLE"));
        try {
            YouTubeVideo.status(late, System.nanoTime() - 1);
        } catch (SocketTimeoutException expected) {
            return;
        }
        throw new AssertionError("too late: nothing is known");
    }

    public void testTheRestOfThePageIsNotRead() throws IOException {
        byte[] said = page("OK");
        byte[] heavy = java.util.Arrays.copyOf(said, 1_000_000);
        ByteArrayInputStream page = new ByteArrayInputStream(heavy);
        YouTubeVideo.status(page, LATER);
        assertEquals("read", 16 * 1024, heavy.length - page.available());
    }
}
