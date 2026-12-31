package fr.aurora.telephone.backend;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.MalformedURLException;
import java.net.URL;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * What a provider answers at a stream's address: asked once a title failed to play, so the player
 * can say why (nobody lets us in, a refusal, a film without a byte). The PC's probe, asked the same
 * way and answering the same four facts (apps/electron-backend/src/app/events/stream-probe.ts, and
 * hosted-stream-probe-router.ts for the phone's browser).
 *
 * Never behind a guard that spares a silent provider: whether it is silent is the question. The
 * address holds the account's password: it is in no answer and no log.
 */
final class StreamProbe {
    private static final int ANSWER_MS = 10_000;
    /** How long a body may stay silent before its emptiness is left unsaid. */
    private static final int BODY_MS = 5_000;
    /** What a GET asks for; a whole HTML page shorter than this stands in the film's place. */
    private static final int FIRST_BYTES = 4096;
    private static final int MAX_REDIRECTS = 5;
    /** No connection was ever let in (never-connected.ts). A time-out is not one of them: a slow server takes connections too. */
    private static final Set<String> NEVER_CONNECTED =
        new HashSet<String>(Arrays.asList("ENOTFOUND", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH"));

    private final int answerMs;
    private final int bodyMs;

    StreamProbe() {
        this(ANSWER_MS, BODY_MS);
    }

    StreamProbe(int answerMs, int bodyMs) {
        this.answerMs = answerMs;
        this.bodyMs = bodyMs;
    }

    /** {@code { status, latencyMs, emptyBody, unreachable }}, or null when {@code body} asks for no probe. */
    @SuppressWarnings("unchecked")
    Map<String, Object> answer(String body) {
        Object parsed;
        try {
            parsed = Json.parse(body == null ? "" : body);
        } catch (RuntimeException e) {
            return null;
        }
        if (!(parsed instanceof Map)) return null;
        Map<String, Object> ask = (Map<String, Object>) parsed;
        URL url = webAddress(null, Json.optString(ask, "url"));
        String method = Json.optString(ask, "method");
        if (url == null || !("GET".equals(method) || "HEAD".equals(method))) return null;
        boolean readsBody = "GET".equals(method) && Boolean.TRUE.equals(ask.get("detectEmptyBody"));
        return facts(url, method, headersOf(ask, method), readsBody);
    }

    private Map<String, Object> facts(URL url, String method, Map<String, String> headers, boolean readsBody) {
        Map<String, Object> facts = Json.object();
        HttpURLConnection connection = null;
        long started = System.nanoTime();
        try {
            connection = open(url, method, headers);
            int status = connection.getResponseCode();
            // The answer's time, not the body's.
            long latencyMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
            Boolean empty = readsBody && status >= 200 && status < 300 ? bodyIsEmpty(connection) : null;
            facts.put("status", Integer.valueOf(status));
            facts.put("latencyMs", Long.valueOf(latencyMs));
            if (empty != null) facts.put("emptyBody", empty);
        } catch (IOException e) {
            facts.put("status", Integer.valueOf(0));
            if (NEVER_CONNECTED.contains(HttpFetcher.codeOf(e))) facts.put("unreachable", Boolean.TRUE);
        } catch (RuntimeException e) {
            // A header no request can carry: nothing was asked, nothing is known.
            facts.put("status", Integer.valueOf(0));
        } finally {
            // Cuts the stream at once: its place on the account is free for « Réessayer ».
            if (connection != null) connection.disconnect();
        }
        return facts;
    }

    /** The one that answered, redirects followed; the caller disconnects it. */
    private HttpURLConnection open(URL url, String method, Map<String, String> headers) throws IOException {
        for (int redirects = 0; ; redirects++) {
            HttpURLConnection connection = (HttpURLConnection) url.openConnection();
            boolean answered = false;
            try {
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(answerMs);
                connection.setReadTimeout(answerMs);
                connection.setRequestMethod(method);
                for (Map.Entry<String, String> header : headers.entrySet()) {
                    connection.setRequestProperty(header.getKey(), header.getValue());
                }
                int status = connection.getResponseCode();
                if (status < 100) throw new IOException("Not an HTTP answer");
                if (status != 301 && status != 302 && status != 303 && status != 307 && status != 308) {
                    answered = true;
                    return connection;
                }
                URL next = webAddress(url, connection.getHeaderField("Location"));
                if (next == null || redirects == MAX_REDIRECTS) throw new IOException("A redirect that leads nowhere");
                headers = HttpFetcher.headersForRedirect(headers, url, next);
                url = next;
            } finally {
                if (!answered) connection.disconnect();
            }
        }
    }

    /** True: it ended before a byte, or it was a short HTML page. Null: it neither sent nor ended in time. */
    private Boolean bodyIsEmpty(HttpURLConnection connection) {
        String type = connection.getContentType();
        boolean page = type != null && type.trim().toLowerCase(Locale.ROOT).matches("text/html\\b.*");
        // Android fixes a connection's read time-out when it opens: this shorter one needs its own thread.
        FutureTask<Boolean> reading = new FutureTask<Boolean>(() -> {
            InputStream in = connection.getInputStream();
            byte[] chunk = new byte[FIRST_BYTES];
            int total = 0;
            for (int read; (read = in.read(chunk)) != -1; ) {
                total += read;
                if (total > 0 && (!page || total >= FIRST_BYTES)) return Boolean.FALSE;
            }
            return Boolean.TRUE;
        });
        Thread reader = new Thread(reading, "stream-probe");
        reader.setDaemon(true);
        reader.start();
        try {
            return reading.get(bodyMs, TimeUnit.MILLISECONDS);
        } catch (ExecutionException | TimeoutException e) {
            return null;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        }
    }

    /** What the playlist plays this stream with: a server that wants them refuses a request without them. */
    static Map<String, String> headersOf(Map<String, Object> ask, String method) {
        Map<String, String> headers = new LinkedHashMap<String, String>();
        headers.put("Accept", "*/*");
        // Android asks for gzip otherwise, and hides the length.
        headers.put("Accept-Encoding", "identity");
        headers.put("User-Agent", HttpFetcher.DEFAULT_USER_AGENT);
        // Some servers refuse a bare HEAD but answer a tiny ranged GET.
        if ("GET".equals(method)) headers.put("Range", "bytes=0-" + (FIRST_BYTES - 1));
        String[][] own = {{"User-Agent", "userAgent"}, {"Referer", "referer"}, {"Origin", "origin"}};
        for (String[] header : own) {
            String value = Json.optString(ask, header[1]);
            if (value != null && !value.trim().isEmpty()) headers.put(header[0], value.trim());
        }
        return headers;
    }

    /** {@code spec} as an http(s) address, from {@code base} when it is relative; null for anything else. */
    private static URL webAddress(URL base, String spec) {
        if (spec == null) return null;
        try {
            URL url = new URL(base, spec);
            boolean web = url.getProtocol().equals("http") || url.getProtocol().equals("https");
            return web && !url.getHost().isEmpty() ? url : null;
        } catch (MalformedURLException e) {
            return null;
        }
    }
}
