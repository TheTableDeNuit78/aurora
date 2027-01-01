package fr.aurora.telephone.backend;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLConnection;

/** One request for a film, followed to where the provider keeps it. */
final class FilmConnection {

    private static final int CONNECT_MS = 15_000;
    /** A film stopped short is asked again, from where it was. */
    private static final int READ_MS = 30_000;
    private static final int MAX_REDIRECTS = 5;

    /** Whoever may cut it is told of each connection before it is opened: it may wait less for it, and refuses it by throwing. */
    interface Holder {
        void hold(HttpURLConnection connection) throws IOException;
    }

    /** By which network: the phone's own choice, or the one Android gave to a transfer. */
    interface Opener {
        URLConnection open(URL place) throws IOException;
    }

    private FilmConnection() {}

    /**
     * The provider sends each film elsewhere, often from https to http, which HttpURLConnection does not follow.
     *
     * @param range null from the start.
     */
    static HttpURLConnection open(String url, String range, String userAgent, Opener opener, Holder holder) throws IOException {
        URL place = new URL(url);
        for (int redirects = 0; ; redirects++) {
            if (!place.getProtocol().equals("http") && !place.getProtocol().equals("https")) throw new IOException("Not a web address");
            HttpURLConnection connection = (HttpURLConnection) opener.open(place);
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(CONNECT_MS);
            connection.setReadTimeout(READ_MS);
            connection.setRequestProperty("Accept", "*/*");
            // The bytes of the file, as they are: their places are counted.
            connection.setRequestProperty("Accept-Encoding", "identity");
            if (range != null) connection.setRequestProperty("Range", range);
            if (userAgent != null) connection.setRequestProperty("User-Agent", userAgent);
            holder.hold(connection);
            try {
                int status = connection.getResponseCode();
                String next = connection.getHeaderField("Location");
                if (status < 301 || status > 308 || status == 304 || next == null) return connection;
                if (redirects == MAX_REDIRECTS) throw new IOException("Too many redirects");
                place = new URL(place, next);
            } catch (IOException | RuntimeException e) {
                connection.disconnect();
                throw e;
            }
            connection.disconnect();
        }
    }

    /** « bytes 1000-1999/5000 »: 1000. A place not said is past any start. */
    static long startOf(String contentRange) {
        try {
            return Long.parseLong(contentRange.substring(contentRange.indexOf(' ') + 1, contentRange.indexOf('-')).trim());
        } catch (RuntimeException unsaid) {
            return Long.MAX_VALUE / 2;
        }
    }
}
