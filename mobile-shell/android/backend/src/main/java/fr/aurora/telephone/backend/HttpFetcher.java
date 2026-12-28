package fr.aurora.telephone.backend;

import java.io.ByteArrayOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.MalformedURLException;
import java.net.NoRouteToHostException;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.Charset;
import java.util.Collections;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.zip.GZIPInputStream;
import java.util.zip.InflaterInputStream;

import javax.net.ssl.SSLException;
import javax.net.ssl.SSLHandshakeException;
import javax.net.ssl.SSLPeerUnverifiedException;

/**
 * The outbound side of the backend: GET a provider URL as text, following up
 * to five redirects (cross-protocol included, like the web backend's manual
 * redirect loop) and, like its ValidatedHttpClient, dropping Authorization,
 * Cookie, Proxy-Authorization, SN and Host when a redirect leaves the origin;
 * decoding gzip/deflate, with a per-request timeout.
 *
 * Failures are reported as {@link ProviderException}: an HTTP status with its
 * reason phrase, or a Node-style error code (ENOTFOUND, ECONNREFUSED,
 * ETIMEDOUT, ...) so the PWA's error toasts read the same as with Docker.
 */
public class HttpFetcher {

    /** User-Agent some Xtream panels require (XTREAM_CLIENT_USER_AGENT in IPTVnator). */
    public static final String DEFAULT_USER_AGENT = "VLC/3.0.18 LibVLC/3.0.18";
    private static final int MAX_REDIRECTS = 5;
    /**
     * An answer read as a text costs several times its size (bytes, a String, the record built from
     * it, the serialised response), so this cap follows the heap: an eighth of it, 64 MB at most
     * (32 MB on the 256 MB largeHeap of a 1 GB stick). Exhausting the heap would not stay on the
     * request thread: any other thread's allocation could fail and take the whole app down.
     */
    static final long MAX_BODY_BYTES = Math.min(64L * 1024 * 1024, Runtime.getRuntime().maxMemory() / 8);
    static final long MAX_JSON_BYTES = jsonCap(Runtime.getRuntime().maxMemory());
    private static final Charset UTF8 = Charset.forName("UTF-8");

    /**
     * A catalogue costs its own size ({@link #readJson}), and the page may ask for its three lists at
     * once: a quarter of the heap each, the last one is the app's. 106 623 films make 44 MB.
     */
    static long jsonCap(long heap) {
        return heap / 4;
    }

    /** The body exceeds the cap (declared up front, or found while reading). */
    static final class TooLargeException extends IOException {
        private static final long serialVersionUID = 1L;

        TooLargeException() {
            super("Response too large");
        }
    }

    private static final class EncodedBody extends FilterInputStream {
        private final long declared;
        private final long limit;
        private final byte[] singleByte = new byte[1];
        private long count;
        private boolean eof;
        private IOException failure;

        EncodedBody(InputStream in, long declared, long limit) {
            super(in);
            this.declared = declared;
            this.limit = limit;
        }

        @Override
        public int read() throws IOException {
            return read(singleByte, 0, 1) == -1 ? -1 : singleByte[0] & 0xff;
        }

        @Override
        public int read(byte[] buffer, int offset, int length) throws IOException {
            try {
                int read = super.read(buffer, offset, length);
                if (read == -1) eof = true;
                else count += read;
                if (count > limit) throw new TooLargeException();
                return read;
            } catch (IOException e) {
                failure = e;
                throw e;
            }
        }

        @Override
        public int available() {
            // Android's gzip decoder uses this to decide whether to try the next member.
            return eof || count == declared ? 0 : 1;
        }

        void requireComplete() throws IOException {
            if (failure != null) throw failure;
            if ((declared >= 0 && count != declared) || (declared < 0 && !eof && read() != -1)) {
                throw new IOException("Incomplete provider response");
            }
        }
    }

    public static final class Result {
        public final int status;
        /** Null when the answer is {@link #json}. */
        public final String body;
        /** One whole JSON document, as the provider wrote it; only from {@link #getJson}. */
        final Utf8Sink json;
        public final String contentType;

        Result(int status, String body, String contentType) {
            this(status, body, null, contentType);
        }

        private Result(int status, String body, Utf8Sink json, String contentType) {
            this.status = status;
            this.body = body;
            this.json = json;
            this.contentType = contentType;
        }
    }

    /**
     * Same rule as the web backend's ValidatedHttpClient (SENSITIVE_HEADERS): identity
     * headers never follow a redirect to another origin (scheme, host or effective port).
     * Returns the same map when the origin is unchanged, a filtered copy otherwise.
     */
    static Map<String, String> headersForRedirect(Map<String, String> headers, URL from, URL to) {
        if (headers == null || sameOrigin(from, to)) return headers;
        Map<String, String> kept = new LinkedHashMap<String, String>();
        for (Map.Entry<String, String> header : headers.entrySet()) {
            String name = header.getKey().toLowerCase(Locale.ROOT);
            if (name.equals("authorization") || name.equals("cookie") || name.equals("proxy-authorization")
                || name.equals("sn") || name.equals("host")) continue;
            kept.put(header.getKey(), header.getValue());
        }
        return kept;
    }

    static boolean sameOrigin(URL a, URL b) {
        int portA = a.getPort() == -1 ? a.getDefaultPort() : a.getPort();
        int portB = b.getPort() == -1 ? b.getDefaultPort() : b.getPort();
        return a.getProtocol().equalsIgnoreCase(b.getProtocol()) && a.getHost().equalsIgnoreCase(b.getHost()) && portA == portB;
    }

    private static final class RequestProgress {
        boolean initialResponded;
    }

    /** What the phone goes out by, another word as soon as it changes; one for good here. */
    public String network() {
        return "";
    }

    public Result get(String url, Map<String, String> headers, int timeoutMs) throws ProviderException {
        return get(url, headers, timeoutMs, null);
    }

    /** {@code onConnect} runs once the provider lets the request in, long before a slow one answers. */
    public Result get(String url, Map<String, String> headers, int timeoutMs, Runnable onConnect) throws ProviderException {
        return send(url, headers, timeoutMs, onConnect, null);
    }

    /** {@link #get} for an answer that should be JSON, a whole catalogue at times: {@link #readJson}. */
    public Result getJson(String url, Map<String, String> headers, int timeoutMs, Runnable onConnect, Caller caller) throws ProviderException {
        return send(url, headers, timeoutMs, onConnect, caller);
    }

    /** {@code caller}: who waits for the JSON; null for a text. */
    private Result send(String url, Map<String, String> headers, int timeoutMs, Runnable onConnect, Caller caller) throws ProviderException {
        RequestProgress progress = new RequestProgress();
        try {
            return fetch(url, headers, timeoutMs, onConnect, caller, progress);
        } catch (ProviderException failure) {
            failure.initialResponded |= progress.initialResponded;
            throw failure;
        }
    }

    public Result testConnection(String url, Map<String, String> headers, int timeoutMs, Runnable onConnect) throws ProviderException {
        return get(url, headers, timeoutMs, onConnect);
    }

    private Result fetch(String url, Map<String, String> headers, int timeoutMs, Runnable onConnect, Caller caller, RequestProgress progress) throws ProviderException {
        long limit = caller == null ? MAX_BODY_BYTES : MAX_JSON_BYTES;
        Set<String> visited = new HashSet<String>();
        String current = url;
        for (int redirects = 0; ; redirects++) {
            if (!visited.add(current)) throw new ProviderException("Redirect cycle detected", "ERR_REDIRECT_CYCLE");
            HttpURLConnection connection;
            try {
                URL target = new URL(current);
                String protocol = target.getProtocol().toLowerCase();
                if (!protocol.equals("http") && !protocol.equals("https")) {
                    throw new ProviderException("Only http and https provider URLs are supported", "ERR_INVALID_PROTOCOL");
                }
                connection = (HttpURLConnection) target.openConnection();
            } catch (MalformedURLException e) {
                throw new ProviderException("Invalid URL", "ERR_INVALID_URL");
            } catch (IOException e) {
                throw mapNetworkError(e);
            }
            try {
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(timeoutMs);
                connection.setReadTimeout(timeoutMs);
                try {
                    connection.setRequestMethod("GET");
                } catch (java.net.ProtocolException e) {
                    throw new ProviderException("GET not supported", "EPROTO");
                }
                connection.setRequestProperty("Accept-Encoding", "gzip, deflate");
                connection.setRequestProperty("Accept", "*/*");
                boolean userAgentSet = false;
                if (headers != null) {
                    for (Map.Entry<String, String> header : headers.entrySet()) {
                        connection.setRequestProperty(header.getKey(), header.getValue());
                        if (header.getKey().equalsIgnoreCase("User-Agent")) userAgentSet = true;
                    }
                }
                if (!userAgentSet) connection.setRequestProperty("User-Agent", DEFAULT_USER_AGENT);

                int status;
                try {
                    connection.connect();
                    if (redirects == 0 && onConnect != null) onConnect.run();
                    status = connection.getResponseCode();
                    if (status >= 100 && status <= 599) progress.initialResponded = true;
                } catch (IOException e) {
                    throw mapNetworkError(e);
                }
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    String location = connection.getHeaderField("Location");
                    if (location == null || location.isEmpty()) {
                        throw new ProviderException("Redirect response did not include a location", "ERR_REDIRECT_LOCATION");
                    }
                    if (redirects >= MAX_REDIRECTS) throw new ProviderException("Too many redirects", "ERR_TOO_MANY_REDIRECTS");
                    try {
                        URL from = new URL(current);
                        URL next = new URL(from, location);
                        headers = headersForRedirect(headers, from, next);
                        current = next.toString();
                    } catch (MalformedURLException e) {
                        throw new ProviderException("Redirect location is not a valid URL", "ERR_REDIRECT_LOCATION");
                    }
                    continue;
                }
                if (status < 200 || status >= 300) {
                    String reason;
                    try {
                        reason = connection.getResponseMessage();
                    } catch (IOException e) {
                        reason = null;
                    }
                    throw new ProviderException(status, reason == null || reason.isEmpty() ? "HTTP " + status : reason);
                }
                String contentType = connection.getContentType();
                // Declared size first: an oversized answer is refused before a byte of it is read.
                long declared = connection.getContentLengthLong();
                if (declared > limit) throw tooLarge();
                InputStream in;
                try {
                    in = connection.getInputStream();
                } catch (IOException e) {
                    throw mapNetworkError(e);
                }
                String encoding = connection.getContentEncoding();
                encoding = encoding == null ? "" : encoding.toLowerCase(Locale.ROOT);
                boolean gzip = encoding.contains("gzip");
                boolean compressed = gzip || encoding.contains("deflate");
                try {
                    EncodedBody wire = compressed ? new EncodedBody(in, declared, limit) : null;
                    if (wire != null) in = gzip ? new GZIPInputStream(wire) : new InflaterInputStream(wire);
                    long plain = compressed ? -1 : declared;
                    Result result = caller != null ? readJson(status, in, plain, contentType, limit, caller)
                        : new Result(status, new String(readAll(in, plain, limit), charsetOf(contentType)), contentType);
                    if (wire != null) wire.requireComplete();
                    return result;
                } catch (TooLargeException e) {
                    throw tooLarge();
                } catch (IOException e) {
                    // Receiving headers is not a successful request when the body cannot be read.
                    throw mapNetworkError(e);
                } finally {
                    try {
                        in.close();
                    } catch (IOException ignored) {
                        // ignore
                    }
                }
            } finally {
                connection.disconnect();
            }
        }
    }

    private static Charset charsetOf(String contentType) {
        if (contentType != null) {
            int idx = contentType.toLowerCase().indexOf("charset=");
            if (idx >= 0) {
                String name = contentType.substring(idx + 8).trim();
                int end = name.indexOf(';');
                if (end >= 0) name = name.substring(0, end).trim();
                name = name.replace("\"", "");
                try {
                    return Charset.forName(name);
                } catch (RuntimeException ignored) {
                    // fall through to UTF-8
                }
            }
        }
        return UTF8;
    }

    static ProviderException tooLarge() {
        return new ProviderException("Provider response is too large for this device", "ERR_RESPONSE_TOO_LARGE");
    }

    /**
     * Reads at most {@code limit} bytes. A known plain size ({@code declared} &gt;= 0) sizes the
     * buffer once instead of doubling it, and rejects premature EOF.
     */
    static byte[] readAll(InputStream in, long declared, long limit) throws IOException {
        if (declared > limit) throw new TooLargeException();
        ByteArrayOutputStream out = new ByteArrayOutputStream(declared > 0 ? (int) declared : 64 * 1024);
        byte[] buffer = new byte[16 * 1024];
        long total = 0;
        int read;
        while ((read = in.read(buffer)) != -1) {
            total += read;
            if (total > limit) throw new TooLargeException();
            out.write(buffer, 0, read);
        }
        if (declared >= 0 && total != declared) throw new IOException("Incomplete provider response");
        return out.toByteArray();
    }

    /**
     * A catalogue is held once: in the pieces it came in, checked on the way ({@link JsonCheck}), and
     * the page is served from them. Another charset, sloppy JSON or a web page is a text, as in {@link #get}.
     * It stops on the way once the page gave up.
     */
    static Result readJson(int status, InputStream in, long declared, String contentType, long limit, Caller caller) throws IOException {
        if (declared > limit) throw new TooLargeException();
        Utf8Sink kept = new Utf8Sink();
        JsonCheck check = new JsonCheck();
        byte[] buffer = new byte[16 * 1024];
        long total = 0;
        int read;
        while ((read = in.read(buffer)) != -1) {
            int from = total == 0 && startsWithBom(buffer, read) ? 3 : 0;
            total += read;
            if (total > limit) throw new TooLargeException();
            if (caller.left()) throw new IOException("The page gave up");
            check.read(buffer, from, read);
            kept.write(buffer, from, read);
        }
        if (declared >= 0 && total != declared) throw new IOException("Incomplete provider response");
        Charset charset = charsetOf(contentType);
        if (check.valid() && charset.equals(UTF8)) return new Result(status, null, kept, contentType);
        if (total > MAX_BODY_BYTES) throw new TooLargeException();
        return new Result(status, new String(kept.toByteArray(), charset), contentType);
    }

    private static boolean startsWithBom(byte[] bytes, int length) {
        return length >= 3 && bytes[0] == (byte) 0xEF && bytes[1] == (byte) 0xBB && bytes[2] == (byte) 0xBF;
    }

    /** Only exclusive, bounded protocol evidence can authorize an explicit HTTP probe. */
    private static boolean isWrongVersion(SSLException failure) {
        Set<Throwable> seen = Collections.newSetFromMap(new IdentityHashMap<Throwable, Boolean>());
        for (Throwable part = failure; part != null; part = part.getCause()) {
            if (!seen.add(part) || seen.size() > 64 || part.getSuppressed().length != 0) return false;
            if (!(part instanceof SSLException) || part instanceof SSLPeerUnverifiedException) return false;
            String message = part.getMessage() == null ? "" : part.getMessage().toLowerCase(Locale.ROOT);
            if (message.contains("certificate") || message.contains("certpath") || message.contains("pkix")
                || message.contains("trust anchor") || message.contains("subject alternative") || message.contains("hostname mismatch")) return false;
            boolean positive = message.replace('_', ' ').contains("wrong version number")
                || message.contains("unsupported or unrecognized ssl message")
                || message.contains("unrecognized ssl message, plaintext connection");
            if (!positive) return false;
        }
        return true;
    }

    private static boolean isConnectionRefused(ConnectException failure) {
        Set<Throwable> seen = Collections.newSetFromMap(new IdentityHashMap<Throwable, Boolean>());
        for (Throwable part = failure; part != null; part = part.getCause()) {
            if (!seen.add(part) || seen.size() > 64 || part.getSuppressed().length != 0) return false;
            if (!(part instanceof ConnectException) && !part.getClass().getName().equals("android.system.ErrnoException")) return false;
            String message = part.getMessage() == null ? "" : part.getMessage().toLowerCase(Locale.ROOT);
            if (message.contains("unreachable") || message.contains("enetunreach") || message.contains("ehostunreach")
                || message.contains("econnreset") || message.contains("etimedout") || message.contains("timed out")) return false;
            if (!message.matches("(?s).*\\b(econnrefused|connection refused)\\b.*")) return false;
        }
        return true;
    }

    static String codeOf(IOException e) {
        if (e instanceof UnknownHostException) return "ENOTFOUND";
        if (e instanceof ConnectException && isConnectionRefused((ConnectException) e)) return "ECONNREFUSED";
        if (e instanceof NoRouteToHostException) return "EHOSTUNREACH";
        if (e instanceof SocketTimeoutException) return "ETIMEDOUT";
        if (e instanceof SSLPeerUnverifiedException) return "ERR_TLS_CERT_ALTNAME_INVALID";
        if (e instanceof SSLException && isWrongVersion((SSLException) e)) return "ERR_SSL_WRONG_VERSION_NUMBER";
        if (e instanceof SSLHandshakeException) return "UNABLE_TO_VERIFY_LEAF_SIGNATURE";
        if (e instanceof SSLException) return "EPROTO";
        String message = e.getMessage() == null ? "" : e.getMessage().toLowerCase();
        if (message.contains("reset")) return "ECONNRESET";
        if (message.contains("unreachable")) return "ENETUNREACH";
        // Android's transport drops the reason (« Failed to connect to /1.2.3.4:80 »): not to be called a refusal.
        if (e instanceof ConnectException) return "EHOSTUNREACH";
        return "EIO";
    }

    static ProviderException mapNetworkError(IOException e) {
        return new ProviderException(e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage(), codeOf(e));
    }

    /** Convenience for callers that pass no headers. */
    public static Map<String, String> headers(String... keyValues) {
        Map<String, String> map = new LinkedHashMap<String, String>();
        for (int i = 0; i + 1 < keyValues.length; i += 2) map.put(keyValues[i], keyValues[i + 1]);
        return map;
    }
}
