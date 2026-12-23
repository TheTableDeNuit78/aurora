package fr.aurora.telephone.backend;

import static fr.aurora.telephone.backend.TestMain.assertEquals;
import static fr.aurora.telephone.backend.TestMain.assertTrue;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/** The PC's stream-probe.spec.ts, for the app's own probe: a real server on this machine, no provider. */
public class StreamProbeTest {
    /** At the end of an answer: the server then says nothing more, and waits for the probe to leave. */
    private static final String HELD = "<held>";
    private static final String OK = "HTTP/1.1 200 OK\r\nConnection: close\r\n";

    /** Gives each connection its answer, in turn, and keeps what it was asked. */
    private static final class Provider implements AutoCloseable {
        final List<String> asked = Collections.synchronizedList(new ArrayList<String>());
        private final ServerSocket listener = new ServerSocket(0, 10, InetAddress.getByName("127.0.0.1"));
        private final Thread thread;
        volatile boolean left;

        Provider(String... answers) throws IOException {
            thread = new Thread(() -> {
                for (String answer : answers) {
                    try (Socket socket = listener.accept()) {
                        socket.setSoTimeout(8000);
                        BufferedReader in = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII));
                        StringBuilder request = new StringBuilder();
                        for (String line; (line = in.readLine()) != null && !line.isEmpty(); ) request.append(line).append('\n');
                        asked.add(request.toString());
                        socket.getOutputStream().write(answer.replace(HELD, "").getBytes(StandardCharsets.US_ASCII));
                        socket.getOutputStream().flush();
                        if (answer.endsWith(HELD)) left = hasLeft(in);
                    } catch (IOException e) {
                        // The probe took what it wanted and left, or the test is over.
                    }
                }
            }, "synthetic-provider");
            thread.start();
        }

        private static boolean hasLeft(BufferedReader in) {
            try {
                return in.read() == -1;
            } catch (java.net.SocketTimeoutException e) {
                return false;
            } catch (IOException e) {
                return true;
            }
        }

        String url() {
            return "http://127.0.0.1:" + listener.getLocalPort() + "/movie/user/pass/7.mkv";
        }

        @Override
        public void close() throws Exception {
            listener.close();
            thread.join(9000);
            assertTrue("server thread finished", !thread.isAlive());
        }
    }

    private static String ask(String url, String method, String more) {
        return "{\"url\":" + Json.write(url) + ",\"method\":\"" + method + "\"" + more + "}";
    }

    /** What the page is told, without the time it took: checked apart, on every answer. */
    private static String told(StreamProbe probe, String ask) {
        Map<String, Object> facts = probe.answer(ask);
        Object latency = facts.remove("latencyMs");
        assertEquals("a time with an answer, none without", !facts.get("status").equals(0), latency != null);
        assertTrue("a time that can be", latency == null || ((Long) latency >= 0 && (Long) latency < 8000));
        return facts.toString();
    }

    private static String told(String answer, String method, String more) throws Exception {
        try (Provider provider = new Provider(answer)) {
            return told(new StreamProbe(), ask(provider.url(), method, more));
        }
    }

    public void testSaysWhatTheProviderAnswers() throws Exception {
        String body = ",\"detectEmptyBody\":true";
        assertEquals("gone", "{status=404}", told("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n", "GET", body));
        assertEquals("somebody holds the account", "{status=407}", told("HTTP/1.1 407 Taken\r\nContent-Length: 0\r\n\r\n", "GET", body));
        assertEquals("a film", "{status=206, emptyBody=false}",
            told("HTTP/1.1 206 Partial Content\r\nContent-Length: 4\r\n\r\nfilm", "GET", body));
        assertEquals("a film that goes on", "{status=200, emptyBody=false}", told(OK + "Content-Type: video/mp4\r\n\r\nf" + HELD, "GET", body));
        assertEquals("no length, no byte", "{status=200, emptyBody=true}", told(OK + "\r\n", "GET", body));
        assertEquals("a length of zero", "{status=200, emptyBody=true}",
            told("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n" + HELD, "GET", body));
        assertEquals("not asked", "{status=200}", told(OK + "\r\n", "GET", ""));
        assertEquals("asked with another word than true", "{status=200}", told(OK + "\r\n", "GET", ",\"detectEmptyBody\":\"true\""));
        assertEquals("only a film is read", "{status=304}", told("HTTP/1.1 304 Not Modified\r\nConnection: close\r\n\r\n", "GET", body));
        assertEquals("a HEAD has no body to read", "{status=200}", told(OK + "\r\n", "HEAD", body));
    }

    public void testAShortHtmlPageIsNoFilm() throws Exception {
        String body = ",\"detectEmptyBody\":true";
        String html = OK + "Content-Type: Text/HTML; charset=utf-8\r\n\r\n";
        assertEquals("the provider's page", "{status=200, emptyBody=true}", told(html + "FAILED TO CONNECT", "GET", body));
        String film = new String(new char[4096]).replace('\0', 'x');
        assertEquals("a film wrongly labelled", "{status=200, emptyBody=false}", told(html + film + HELD, "GET", body));
        assertEquals("the same page, said to be a film", "{status=200, emptyBody=false}",
            told(OK + "Content-Type: video/mp4\r\n\r\nFAILED TO CONNECT", "GET", body));
    }

    public void testAsksTheWayThePlaylistPlays() throws Exception {
        String own = ",\"userAgent\":\" My Player/1 \",\"referer\":\"http://ref.example\",\"origin\":\"http://origin.example\"";
        try (Provider provider = new Provider(OK + "\r\n", OK + "\r\n")) {
            told(new StreamProbe(), ask(provider.url(), "GET", own));
            told(new StreamProbe(), ask(provider.url(), "HEAD", ",\"userAgent\":\" \",\"referer\":null"));
            String get = provider.asked.get(0), head = provider.asked.get(1);
            assertTrue(get, get.startsWith("GET /movie/user/pass/7.mkv HTTP/1.1\n"));
            for (String line : new String[] {"User-Agent: My Player/1", "Referer: http://ref.example", "Range: bytes=0-4095", "Accept-Encoding: identity"}) {
                assertTrue(line + " in " + get, get.contains("\n" + line + "\n"));
            }
            assertTrue(head, head.startsWith("HEAD "));
            assertTrue(head, head.contains("\nUser-Agent: " + HttpFetcher.DEFAULT_USER_AGENT + "\n"));
            assertTrue(head, !head.contains("Range:") && !head.contains("Referer:"));
        }
        // This machine's Java never sends « Origin » itself; Android's does.
        @SuppressWarnings("unchecked")
        Map<String, Object> ask = (Map<String, Object>) Json.parse(ask("http://provider.example/7.mkv", "GET", own));
        assertEquals("origin", "http://origin.example", StreamProbe.headersOf(ask, "GET").get("Origin"));
    }

    public void testFollowsTheProvidersRedirects() throws Exception {
        String again = "HTTP/1.1 302 Found\r\nConnection: close\r\nLocation: /next\r\n\r\n";
        try (Provider provider = new Provider(again, "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n")) {
            assertEquals("the last one's answer", "{status=403}", told(new StreamProbe(), ask(provider.url(), "GET", "")));
            assertTrue("where it was sent", provider.asked.get(1).startsWith("GET /next "));
        }
        try (Provider provider = new Provider(again, again, again, again, again, again, OK + "\r\n")) {
            assertEquals("round and round", "{status=0}", told(new StreamProbe(), ask(provider.url(), "GET", "")));
            assertEquals("five at most", 6, Integer.valueOf(provider.asked.size()));
        }
        assertEquals("to no web address", "{status=0}", told("HTTP/1.1 302 Found\r\nConnection: close\r\nLocation: rtsp://x/1\r\n\r\n", "GET", ""));
        assertEquals("to nowhere", "{status=0}", told("HTTP/1.1 302 Found\r\nConnection: close\r\n\r\n", "GET", ""));
    }

    public void testNobodyLetsUsIn() throws Exception {
        int closed;
        try (ServerSocket gone = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) {
            closed = gone.getLocalPort();
        }
        String refused = "http://127.0.0.1:" + closed + "/movie/user/pass/7.mkv";
        assertEquals("refused", "{status=0, unreachable=true}", told(new StreamProbe(), ask(refused, "GET", ",\"detectEmptyBody\":true")));
        String unknown = "http://no-such-provider.invalid/movie/user/pass/7.mkv";
        assertEquals("no such name", "{status=0, unreachable=true}", told(new StreamProbe(), ask(unknown, "HEAD", "")));
        // Let in, then no answer: slow, never « nobody lets us in ».
        assertEquals("slow", "{status=0}", slow());
        assertEquals("not a web server", "{status=0}", told("hello\r\n\r\n", "GET", ""));
        // Not a word a request can carry: nothing was asked.
        assertEquals("a header cut in two", "{status=0}", told(new StreamProbe(), ask(refused, "GET", ",\"userAgent\":\"a\\nb\"")));
    }

    private static String slow() throws Exception {
        try (Provider provider = new Provider(HELD)) {
            String facts = told(new StreamProbe(300, 300), ask(provider.url(), "HEAD", ""));
            provider.close();
            assertTrue("it left", provider.left);
            return facts;
        }
    }

    public void testASilentFilmIsLeftUnsaidAndItsPlaceGivenBack() throws Exception {
        try (Provider provider = new Provider(OK + "Content-Type: video/mp4\r\n\r\n" + HELD)) {
            long started = System.nanoTime();
            Map<String, Object> facts = new StreamProbe(6000, 1500).answer(ask(provider.url(), "GET", ",\"detectEmptyBody\":true"));
            assertTrue("the answer's time, not the body's", (Long) facts.remove("latencyMs") < 1500);
            assertEquals("neither a byte nor an end", "{status=200}", facts.toString());
            assertTrue("not as long as an answer may take", (System.nanoTime() - started) / 1_000_000 < 4000);
            provider.close();
            assertTrue("the account's place is free", provider.left);
        }
    }

    public void testTheAppAnswersThePage() throws Exception {
        WebBackend backend = new WebBackend(new HttpFetcher(), "/api");
        String path = "/v1/aurora/stream-probe";
        try (Provider provider = new Provider("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n")) {
            WebBackend.Response response = backend.handle("POST", path, null, ask(provider.url(), "GET", ""));
            assertEquals("answered", 200, Integer.valueOf(response.status));
            assertTrue(response.bodyText(), response.bodyText().matches("\\{\"status\":404,\"latencyMs\":\\d+\\}"));
        }
        String[] noProbe = {null, "", "{", "[]", "{}", "{\"url\":7,\"method\":\"GET\"}", "{\"url\":\"http://x.example/1\"}",
            ask("file:///sdcard/film.mkv", "GET", ""), ask("rtsp://x.example/1", "GET", ""), ask("http://", "GET", ""), ask("film.mkv", "GET", ""),
            ask("http://x.example/1", "POST", ""), ask("http://x.example/1", "get", "")};
        for (String body : noProbe) {
            WebBackend.Response response = backend.handle("POST", path, null, body);
            assertEquals("no probe: " + body, "400 null", response.status + " " + response.bodyText());
        }
        assertEquals("only asked with a POST", 404, Integer.valueOf(backend.handle("GET", path, null, null).status));
    }
}
