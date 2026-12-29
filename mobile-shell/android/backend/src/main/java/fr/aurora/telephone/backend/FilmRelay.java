package fr.aurora.telephone.backend;

import java.io.ByteArrayInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.SequenceInputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * A film the page reads through the app, for what {@link VorbisLength} writes in its start: the provider's own answer
 * otherwise, asked by the page's own identity from the place the page asks. One connection at a time, the last asked:
 * the account has one place.
 */
public final class FilmRelay {

    private static final int CONNECT_MS = 15_000;
    /** A film stopped short is asked again by the page, from where it was. */
    private static final int READ_MS = 30_000;
    private static final int MAX_REDIRECTS = 5;
    /** The tracks come first, sometimes after a poster: past this, the film goes as it is. */
    private static final int LONGEST_START = 1024 * 1024;
    private static final String[] PASSED = {"Content-Range", "Accept-Ranges", "ETag", "Last-Modified", "Cache-Control"};

    /** What the provider answers, the film's start changed. */
    public static final class Answer {
        public final int status;
        public final String contentType;
        public final Map<String, String> headers = new LinkedHashMap<String, String>();
        /** -1 when the provider does not say it. */
        public final long length;
        /** To be closed: it holds the account's place. */
        public final InputStream body;

        private Answer(int status, String contentType, long length, InputStream body) {
            this.status = status;
            this.contentType = contentType;
            this.length = length;
            this.body = body;
        }
    }

    private int turn;
    private HttpURLConnection current;
    private String changedUrl;
    private VorbisLength change = VorbisLength.NONE;

    /**
     * @param range the page's own header, null from the start.
     * @param userAgent the page's own.
     */
    public Answer open(String url, String range, String userAgent) throws IOException {
        int mine = begin();
        HttpURLConnection provider = connect(mine, url, range, userAgent);
        try {
            int status = provider.getResponseCode();
            if (!isLast(mine)) throw new IOException("Another place of a film was asked");
            boolean film = status == 200 || status == 206;
            InputStream body = film ? body(mine, provider, url, status == 206 ? startOf(provider.getHeaderField("Content-Range")) : 0)
                : new ByteArrayInputStream(new byte[0]);
            Answer answer = new Answer(status, provider.getContentType(), film ? provider.getContentLengthLong() : 0, body);
            for (String name : PASSED) {
                String value = provider.getHeaderField(name);
                if (value != null) answer.headers.put(name, value);
            }
            if (!film) provider.disconnect();
            return answer;
        } catch (IOException | RuntimeException e) {
            provider.disconnect();
            throw e;
        }
    }

    /** The one before is let go first: a jump in the film is a new connection. */
    private synchronized int begin() {
        if (current != null) current.disconnect();
        current = null;
        return ++turn;
    }

    private synchronized boolean isLast(int mine) {
        return mine == turn;
    }

    private synchronized void hold(int mine, HttpURLConnection connection) throws IOException {
        if (mine != turn) throw new IOException("Another place of a film was asked");
        current = connection;
    }

    /** The provider sends each film elsewhere, often from https to http, which HttpURLConnection does not follow. */
    private HttpURLConnection connect(int mine, String url, String range, String userAgent) throws IOException {
        URL place = new URL(url);
        for (int redirects = 0; ; redirects++) {
            if (!place.getProtocol().equals("http") && !place.getProtocol().equals("https")) throw new IOException("Not a web address");
            HttpURLConnection connection = (HttpURLConnection) place.openConnection();
            hold(mine, connection);
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(CONNECT_MS);
            connection.setReadTimeout(READ_MS);
            connection.setRequestProperty("Accept", "*/*");
            // The bytes of the file, as they are: their places are counted.
            connection.setRequestProperty("Accept-Encoding", "identity");
            if (range != null) connection.setRequestProperty("Range", range);
            if (userAgent != null) connection.setRequestProperty("User-Agent", userAgent);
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

    private InputStream body(int mine, final HttpURLConnection provider, String url, long start) throws IOException {
        InputStream in = provider.getInputStream();
        if (start == 0) {
            byte[] head = new byte[64 * 1024];
            int read = 0;
            VorbisLength found = null;
            while (found == null && read < LONGEST_START) {
                if (read == head.length) head = Arrays.copyOf(head, 2 * read);
                int more = in.read(head, read, head.length - read);
                if (more < 0) break;
                read += more;
                found = VorbisLength.in(head, read);
            }
            remember(mine, url, found == null ? VorbisLength.NONE : found);
            in = new SequenceInputStream(new ByteArrayInputStream(head, 0, read), in);
        }
        return new Body(in, provider, start, changeOf(url));
    }

    /** Kept for the last film only: the page may ask again for a piece of its start. */
    private synchronized void remember(int mine, String url, VorbisLength found) {
        if (mine != turn) return;
        changedUrl = url;
        change = found;
    }

    private synchronized VorbisLength changeOf(String url) {
        return url.equals(changedUrl) ? change : VorbisLength.NONE;
    }

    /** « bytes 1000-1999/5000 » ; a place not said is past the start, and nothing is changed there. */
    private static long startOf(String contentRange) {
        try {
            return Long.parseLong(contentRange.substring(contentRange.indexOf(' ') + 1, contentRange.indexOf('-')).trim());
        } catch (RuntimeException unsaid) {
            return Long.MAX_VALUE / 2;
        }
    }

    private static final class Body extends FilterInputStream {
        private final HttpURLConnection provider;
        private final VorbisLength change;
        private long position;

        Body(InputStream in, HttpURLConnection provider, long position, VorbisLength change) {
            super(in);
            this.provider = provider;
            this.position = position;
            this.change = change;
        }

        @Override
        public int read() throws IOException {
            byte[] one = new byte[1];
            return read(one, 0, 1) < 0 ? -1 : one[0] & 0xFF;
        }

        @Override
        public int read(byte[] into, int offset, int length) throws IOException {
            int read = super.read(into, offset, length);
            if (read > 0) {
                change.over(into, offset, read, position);
                position += read;
            }
            return read;
        }

        @Override
        public long skip(long count) {
            return 0;
        }

        /** Cut first: closing alone reads on, to use the connection again, and keeps the account's place meanwhile. */
        @Override
        public void close() throws IOException {
            provider.disconnect();
            super.close();
        }
    }
}
