package fr.aurora.telephone.server;

import android.content.Context;
import android.content.res.AssetManager;
import android.os.Build;
import android.util.Log;

import fr.aurora.telephone.Films;
import fr.aurora.telephone.ShellApp;
import fr.aurora.telephone.backend.Caller;
import fr.aurora.telephone.backend.DiagnosticRedactor;
import fr.aurora.telephone.backend.FilmOrders;
import fr.aurora.telephone.backend.FilmRelay;
import fr.aurora.telephone.backend.KeptFilms;
import fr.aurora.telephone.backend.PageKey;
import fr.aurora.telephone.backend.PageStore;
import fr.aurora.telephone.backend.PhoneBase;
import fr.aurora.telephone.backend.ShellSite;
import fr.aurora.telephone.backend.WebBackend;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.net.Socket;
import java.nio.charset.Charset;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import fi.iki.elonen.NanoHTTPD;

/**
 * The loopback HTTP server the WebView talks to:
 * <ul>
 *   <li>{@code /api/base} → the phone's own database ({@link PhoneBase});</li>
 *   <li>{@code /api/films} → the films kept on the phone ({@link FilmOrders});</li>
 *   <li>{@code /kept} → one of them, to be played ({@link KeptFilms}), by the key in its address;</li>
 *   <li>{@code /api/*} → the embedded web backend ({@link WebBackend});</li>
 *   <li>{@code /film?u=} → a film whose sound this Chrome needs help with, and {@code /film/tracks?u=} → its sounds,
 *       {@code /film/languages?u=} → how many sounds and subtitles any film has (both with {@code &patience=}, in seconds, for a
 *       provider that says nothing, and {@code /film/leave?u=} → its place given back), {@code /film/subtitles?u=} → its
 *       subtitles, {@code /film/subtitle/<number>.png} → one of their pictures ({@link FilmRelay});</li>
 *   <li>everything else → Aurora's page ({@link ShellSite}), the one in the APK or a newer one ({@link PageStore}).</li>
 * </ul>
 * Bound to 127.0.0.1 only, and closed to whoever does not hold the {@link PageKey}: every other app of
 * the phone can reach that address. The port is fixed per device (see {@link fr.aurora.telephone.Prefs})
 * because the web app's storage (IndexedDB, localStorage) belongs to the origin.
 */
public final class TvShellServer extends NanoHTTPD {

    private final AssetManager assets;
    private final ShellSite site;
    private final WebBackend backend;
    private final PhoneBase base;
    private final FilmOrders downloads;
    private final KeptFilms kept;
    private final FilmRelay films = new FilmRelay();
    private final int port;
    private final PageKey key;
    /** What the request being served came by: one thread for each connection. */
    private final ThreadLocal<Socket> connection = new ThreadLocal<>();
    /** Same bound as the upstream web backend (express.json limit 16kb): only tiny JSON bodies are legitimate. */
    private static final long MAX_API_BODY_BYTES = 16 * 1024;
    private static final Charset UTF8 = Charset.forName("UTF-8");
    private static final Pattern SUBTITLE = Pattern.compile("/film/subtitle/(\\d{1,9})\\.png");

    public TvShellServer(Context context, int port, PageKey key, PageStore pages) {
        super("127.0.0.1", port);
        this.port = port;
        this.key = key;
        this.assets = context.getApplicationContext().getAssets();
        this.site = new ShellSite(pages.over(this::readAsset), "/api", Build.VERSION.SDK_INT);
        this.backend = new WebBackend(new AndroidHttpFetcher(context), "/api");
        // Neither emptied by Android when the storage runs short, nor copied to Google with the backups.
        this.base = new PhoneBase(new File(context.getNoBackupFilesDir(), "aurora.db").getPath());
        Films queue = ((ShellApp) context.getApplicationContext()).films();
        this.kept = new KeptFilms(queue::queue);
        this.downloads = new FilmOrders(queue::queue, kept);
        setAsyncRunner(new DefaultAsyncRunner() {
            @Override
            public void exec(ClientHandler handler) {
                try {
                    super.exec(handler);
                } catch (RuntimeException | Error e) {
                    // Thread.start() fails with an OutOfMemoryError when the device is short of memory:
                    // uncaught on the listener thread it would kill the app. Drop this connection only;
                    // the WebView retries it.
                    Log.w(ShellApp.TAG, "cannot serve a connection: " + DiagnosticRedactor.redact(e.toString()));
                    closed(handler);
                    handler.close();
                }
            }
        });
    }

    /** NanoHTTPD's client thread catches Exception only; an Error there would take the whole app down. */
    @Override
    protected ClientHandler createClientHandler(final Socket socket, final InputStream in) {
        return new ClientHandler(in, socket) {
            @Override
            public void run() {
                connection.set(socket);
                try {
                    super.run(); // its finally{} closes the socket and unregisters the handler
                } catch (Error e) {
                    Log.e(ShellApp.TAG, "request thread failed: " + DiagnosticRedactor.redact(e.toString()));
                }
            }
        };
    }

    public void start() throws IOException {
        start(NanoHTTPD.SOCKET_READ_TIMEOUT, false);
    }

    /** Another server, on another port, may open the database next. */
    @Override
    public void stop() {
        super.stop();
        base.close();
    }

    public String baseUrl() {
        return "http://127.0.0.1:" + port + "/";
    }

    public int port() {
        return port;
    }

    /** To be given to the WebView before each opening of {@link #baseUrl()}: without it, nothing is served. */
    public String pageCookie() {
        return key.cookie();
    }

    private byte[] readAsset(String relativePath) throws IOException {
        InputStream in;
        try {
            in = assets.open(relativePath, AssetManager.ACCESS_STREAMING);
        } catch (FileNotFoundException e) {
            return null;
        }
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream(64 * 1024);
            byte[] buffer = new byte[16 * 1024];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
            return out.toByteArray();
        } finally {
            in.close();
        }
    }

    /** NanoHTTPD only knows a handful of statuses; the backend uses a few more (422, 502, ...). */
    private static Response.IStatus status(final int code) {
        for (Response.Status known : Response.Status.values()) {
            if (known.getRequestStatus() == code) return known;
        }
        final String reason;
        switch (code) {
            case 422: reason = "Unprocessable Entity"; break;
            case 502: reason = "Bad Gateway"; break;
            case 503: reason = "Service Unavailable"; break;
            case 504: reason = "Gateway Timeout"; break;
            default: reason = "Status " + code;
        }
        return new Response.IStatus() {
            @Override
            public String getDescription() {
                return code + " " + reason;
            }

            @Override
            public int getRequestStatus() {
                return code;
            }
        };
    }

    @Override
    public Response serve(IHTTPSession session) {
        // A player has no cookie of the page's: a film kept has its own key, in its address.
        if (session.getUri().startsWith(KeptFilms.PATH)) return close(kept(session));
        // Before anything is read or looked up: the page's files are behind the key too.
        if (!key.opens(session.getHeaders().get("cookie"))) {
            return close(error(Response.Status.FORBIDDEN, "Only the app's own page is served"));
        }
        String uri = session.getUri();
        try {
            // NanoHTTPD says nothing of a film cut midway: only the end of the connection tells the page.
            if (uri.equals("/film")) return close(film(session));
            if (uri.equals("/film/tracks")) return close(filmTracks(session, false));
            if (uri.equals("/film/languages")) return close(filmTracks(session, true));
            if (uri.equals("/film/leave")) return close(leaveFilm(session));
            if (uri.equals("/film/subtitles")) return close(filmSubtitles(session));
            if (uri.startsWith("/film/subtitle/")) return close(filmSubtitle(uri));
            if (uri.startsWith("/api")) {
                String sub = uri.substring(4);
                boolean toBase = sub.equals("/base");
                boolean toFilms = sub.equals("/films");
                String body = null;
                Method method = session.getMethod();
                if (Method.POST.equals(method) || Method.PUT.equals(method)) {
                    // NanoHTTPD trusts Content-Length and copies the whole body into a byte[] and a String;
                    // an OutOfMemoryError there is not caught by its client thread and kills the process.
                    long declared = 0;
                    String length = session.getHeaders().get("content-length");
                    if (length != null) {
                        try {
                            declared = Long.parseLong(length.trim());
                        } catch (NumberFormatException e) {
                            return close(error(Response.Status.BAD_REQUEST, "invalid Content-Length"));
                        }
                    }
                    if (declared < 0) {
                        return close(error(Response.Status.BAD_REQUEST, "invalid Content-Length"));
                    }
                    long most = toBase ? PhoneBase.MAX_BODY_BYTES : toFilms ? FilmOrders.MAX_BODY_BYTES : MAX_API_BODY_BYTES;
                    if (declared > most) {
                        return close(error(Response.Status.PAYLOAD_TOO_LARGE, "request body too large"));
                    }
                    // Not session.parseBody(): it spools any body of 1 KiB or more to a temp file and
                    // rethrows a failure there (full storage) as a bare java.lang.Error.
                    body = readBody(session.getInputStream(), (int) declared);
                }
                Map<String, List<String>> query = session.getParameters();
                Caller caller = new Caller(connection.get(), session.getInputStream());
                WebBackend.Response r = toBase ? base.answer(body)
                    : toFilms ? downloads.answer(body)
                    : backend.handle(method.name(), sub, query, body, caller);
                // Streamed from the chunks the answer was encoded into: a /parse record of tens of
                // MB is never copied into one array.
                Response response = newFixedLengthResponse(status(r.status), r.contentType, r.openBody(), r.bodyLength());
                for (Map.Entry<String, String> header : r.headers.entrySet()) response.addHeader(header.getKey(), header.getValue());
                return response;
            }
            ShellSite.Resource res = site.serve(uri);
            Response response = newFixedLengthResponse(status(res.status), res.contentType, new ByteArrayInputStream(res.body), res.body.length);
            response.addHeader("Cache-Control", res.cacheControl);
            return response;
        } catch (IOException e) {
            Log.e(ShellApp.TAG, DiagnosticRedactor.redact("serve " + uri + " failed\n" + DiagnosticRedactor.stackTrace(e)));
            return error(Response.Status.INTERNAL_ERROR, "I/O error: " + e.getMessage());
        } catch (RuntimeException e) {
            Log.e(ShellApp.TAG, DiagnosticRedactor.redact("serve " + uri + " crashed\n" + DiagnosticRedactor.stackTrace(e)));
            return error(Response.Status.INTERNAL_ERROR, "Internal error: " + e);
        } catch (OutOfMemoryError e) {
            // NanoHTTPD's ClientHandler only catches Exception: an Error escaping serve() reaches
            // Android's default uncaught handler, which kills the whole process. Once this frame
            // unwinds the request buffers are unreachable, so answering is safe; the PWA shows the
            // message in its usual error toast (same body shape as the backend's 500 answers).
            Log.e(ShellApp.TAG, DiagnosticRedactor.redact("serve " + uri + " ran out of memory"));
            Response r = newFixedLengthResponse(status(500), "application/json; charset=utf-8",
                "{\"message\":\"The provider response is too large for this device's memory\",\"status\":500}");
            return r;
        } catch (StackOverflowError e) {
            // Same reasoning: the JSON reader bounds its nesting (Json.MAX_DEPTH), this is the
            // backstop for any other deep recursion a hostile payload might find.
            Log.e(ShellApp.TAG, DiagnosticRedactor.redact("serve " + uri + " overflowed the stack"));
            return newFixedLengthResponse(status(500), "application/json; charset=utf-8",
                "{\"message\":\"The provider response is too deeply nested for this device\",\"status\":500}");
        } catch (Error e) {
            Log.e(ShellApp.TAG, DiagnosticRedactor.redact("serve " + uri + " failed\n" + DiagnosticRedactor.stackTrace(e)));
            return close(newFixedLengthResponse(status(500), "application/json; charset=utf-8",
                "{\"message\":\"Internal error\",\"status\":500}"));
        }
    }

    private Response kept(IHTTPSession session) {
        try {
            return played(kept.open(session.getUri(), session.getHeaders().get("range")));
        } catch (IOException e) {
            Log.w(ShellApp.TAG, "a film kept cannot be read: " + DiagnosticRedactor.redact(e.toString()));
            return error(Response.Status.INTERNAL_ERROR, "The phone cannot read this film");
        }
    }

    private static Response played(FilmRelay.Answer film) {
        Response response = film.length < 0
            ? newChunkedResponse(status(film.status), film.contentType, film.body)
            : newFixedLengthResponse(status(film.status), film.contentType, film.body, film.length);
        for (Map.Entry<String, String> header : film.headers.entrySet()) response.addHeader(header.getKey(), header.getValue());
        return response;
    }

    private Response film(IHTTPSession session) {
        String url = asked(session, "u");
        if (url == null) return error(Response.Status.BAD_REQUEST, "A film is read by its address");
        try {
            return played(films.open(url, numberOf(session, "sound"), session.getHeaders().get("range"), session.getHeaders().get("user-agent")));
        } catch (IOException e) {
            Log.w(ShellApp.TAG, "a film cannot be read: " + DiagnosticRedactor.redact(e.toString()));
            return error(status(502), "The provider did not answer");
        }
    }

    /** Refused, or not a film: the page asks for it all the same, and hears why. */
    private Response filmTracks(IHTTPSession session, boolean counted) {
        String url = asked(session, "u");
        if (url == null) return error(Response.Status.BAD_REQUEST, "A film is read by its address");
        try {
            String agent = session.getHeaders().get("user-agent");
            int patience = numberOf(session, "patience");
            String tracks = patience > 0 ? films.within(patience * 1000, counted, url, agent)
                : counted ? films.languages(url, agent) : films.tracks(url, agent);
            if (tracks != null) return newFixedLengthResponse(Response.Status.OK, "application/json; charset=utf-8", tracks);
        } catch (IOException e) {
            Log.w(ShellApp.TAG, "the sounds of a film cannot be read: " + DiagnosticRedactor.redact(e.toString()));
        }
        return error(status(502), "The provider gave no film");
    }

    /** Its provider said nothing for the {@code patience} of the two above: the page leaves it. */
    private Response leaveFilm(IHTTPSession session) {
        String url = asked(session, "u");
        if (url == null) return error(Response.Status.BAD_REQUEST, "A film is left by its address");
        films.leave(url);
        return newFixedLengthResponse(Response.Status.OK, "application/json; charset=utf-8", "{}");
    }

    private static String asked(IHTTPSession session, String name) {
        List<String> said = session.getParameters().get(name);
        return said == null || !Method.GET.equals(session.getMethod()) ? null : said.get(0);
    }

    /** Those that went by since {@code after}; 404: another film is read, and the page asks no more for this one. */
    private Response filmSubtitles(IHTTPSession session) {
        String url = asked(session, "u");
        String subtitles = url == null ? null : films.subtitles(url, numberOf(session, "after"));
        return subtitles == null
            ? error(Response.Status.NOT_FOUND, "Not the film being read")
            : newFixedLengthResponse(Response.Status.OK, "application/json; charset=utf-8", subtitles);
    }

    private Response filmSubtitle(String uri) {
        Matcher number = SUBTITLE.matcher(uri);
        byte[] picture = number.matches() ? films.subtitlePicture(Integer.parseInt(number.group(1))) : null;
        if (picture == null) return error(Response.Status.NOT_FOUND, "No such subtitle");
        Response response = newFixedLengthResponse(Response.Status.OK, "image/png", new ByteArrayInputStream(picture), picture.length);
        // The next start of the app counts them from 1 again.
        response.addHeader("Cache-Control", "no-store");
        return response;
    }

    /** The sound to play, by its place in the film, the last line read, or a patience; 0, the first or none, when none is said. */
    private static int numberOf(IHTTPSession session, String name) {
        try {
            return Integer.parseInt(asked(session, name));
        } catch (NumberFormatException unsaid) {
            return 0;
        }
    }

    /** Exactly the declared bytes (bounded by the caller), straight from the socket; null when empty. */
    private static String readBody(InputStream in, int length) throws IOException {
        if (length <= 0) return null;
        byte[] data = new byte[length];
        int off = 0;
        while (off < length) {
            int read = in.read(data, off, length - off);
            if (read == -1) break;
            off += read;
        }
        String text = new String(data, 0, off, UTF8).trim();
        return text.isEmpty() ? null : text;
    }

    /** Loopback traffic gains nothing from compression; NanoHTTPD would otherwise gzip text answers after serve(). */
    @Override
    protected boolean useGzipWhenAccepted(Response r) {
        return false;
    }

    /** The body was not read: close the socket so NanoHTTPD does not parse it as the next keep-alive request. */
    private static Response close(Response response) {
        response.addHeader("Connection", "close");
        return response;
    }

    private static Response error(Response.IStatus status, String message) {
        Response response = newFixedLengthResponse(status, "text/plain; charset=utf-8", message == null ? "" : message);
        return response;
    }
}
