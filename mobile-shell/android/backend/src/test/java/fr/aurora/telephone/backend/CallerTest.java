package fr.aurora.telephone.backend;

import static fr.aurora.telephone.backend.TestMain.assertEquals;
import static fr.aurora.telephone.backend.TestMain.assertTrue;

import java.io.BufferedInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;

/** {@link Caller} at the end of a real connection, then a catalogue nobody waits for any more. */
public class CallerTest {
    private static final int PATIENCE = 5000;

    private interface Look {
        void at(Socket page, Socket ours, InputStream in) throws Exception;
    }

    private static void connected(Look look) throws Exception {
        try (ServerSocket door = new ServerSocket(0, 1, InetAddress.getLoopbackAddress());
             Socket page = new Socket(door.getInetAddress(), door.getLocalPort());
             Socket ours = door.accept()) {
            ours.setSoTimeout(PATIENCE);
            look.at(page, ours, new BufferedInputStream(ours.getInputStream()));
        }
    }

    public void testAPageThatWaitsIsThere() throws Exception {
        connected((page, ours, in) -> {
            Caller caller = new Caller(ours, in, 0);
            for (int look = 0; look < 3; look++) assertTrue("it waits for its answer", !caller.left());
            assertEquals("the server's patience is given back", PATIENCE, ours.getSoTimeout());

            page.getOutputStream().write("GET".getBytes(StandardCharsets.UTF_8));
            for (int wait = 0; in.available() < 3 && wait < 200; wait++) Thread.sleep(10);
            assertTrue("it already asks for more", !caller.left());
            byte[] next = new byte[3];
            for (int read = 0; read < 3; read++) next[read] = (byte) in.read();
            assertEquals("its next request is whole", "GET", new String(next, StandardCharsets.UTF_8));
        });
    }

    public void testAPageThatGaveUpIsGoneForGood() throws Exception {
        connected((page, ours, in) -> {
            Caller caller = new Caller(ours, in, 0);
            page.close();
            for (int look = 0; !caller.left() && look < 200; look++) Thread.sleep(10);
            assertTrue("gone", caller.left());
            assertTrue("for good", caller.left());
            ours.close();
            assertTrue("a broken connection waits for nothing", new Caller(ours, in, 0).left());
        });
    }

    public void testTheConnectionIsNotLookedAtForEachPiece() throws Exception {
        connected((page, ours, in) -> {
            Caller caller = new Caller(ours, in, 60_000);
            ours.close();
            for (int piece = 0; piece < 1000; piece++) assertTrue("no look yet", !caller.left());
        });
        for (int piece = 0; piece < 1000; piece++) assertTrue("an answer to nobody in particular", !Caller.STAYS.left());
    }

    public void testACatalogueNobodyWaitsForStopsOnTheWay() throws Exception {
        final long[] came = { 0 };
        InputStream endless = new InputStream() {
            @Override
            public int read() {
                came[0]++;
                return ' ';
            }

            @Override
            public int read(byte[] buffer, int offset, int length) {
                for (int at = offset; at < offset + length; at++) buffer[at] = ' ';
                came[0] += length;
                return length;
            }
        };
        Caller leaving = new Caller(null, null) {
            private int looks;

            @Override
            boolean left() {
                return ++looks > 3;
            }
        };
        try {
            HttpFetcher.readJson(200, endless, -1, null, 4_000_000, leaving);
            throw new TestMain.AssertionFailed("nobody waits for it");
        } catch (HttpFetcher.TooLargeException wrong) {
            throw new TestMain.AssertionFailed("read up to its cap for nobody");
        } catch (IOException expected) {
            assertTrue("a few pieces, not the whole: " + came[0], came[0] < 100_000);
        }
    }
}
