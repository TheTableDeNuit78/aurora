package fr.aurora.telephone.backend;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Locale;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The films kept on the phone, each at an address of the app's own server: whatever plays or reads a provider's film
 * reads them the same way, its sounds and its subtitles too, without a network. Their pictures are beside them.
 *
 * <p>A player does not send the page's cookie. What opens a film is the key in its address, made at each start of the
 * app: no other app can know it.
 */
public final class KeptFilms {

    public static final String PATH = "/kept/";
    private static final Pattern ADDRESS = Pattern.compile("/kept/([0-9a-f]{32})/(\\d{1,18})(?:\\.\\w{1,5}|/(\\d{1,3}\\.\\w{1,5}))");
    private static final Pattern RANGE = Pattern.compile("bytes=(\\d{0,18})-(\\d{0,18})");

    private final Supplier<FilmDownloads> films;
    private final String key;

    /** @param films asked at the first film only: they are read from the storage. */
    public KeptFilms(Supplier<FilmDownloads> films) {
        this.films = films;
        byte[] random = new byte[16];
        new SecureRandom().nextBytes(random);
        StringBuilder hex = new StringBuilder();
        for (byte one : random) hex.append(String.format(Locale.ROOT, "%02x", one));
        this.key = hex.toString();
    }

    /** From the root of the app's server; null when the film is not here, or not whole. */
    String addressOf(long id) {
        File film = films.get().film(id);
        return film == null ? null : place() + id + "." + extensionOf(film);
    }

    /** What comes before the number of a film, in its address and in those of its pictures. */
    String place() {
        return PATH + key + "/";
    }

    private File file(long id, String picture) {
        return picture == null ? films.get().film(id) : films.get().picture(id, picture);
    }

    /** @param range as the player asked it, or null. */
    public FilmRelay.Answer open(String address, String range) throws IOException {
        Matcher asked = ADDRESS.matcher(address);
        // In the same time whatever the key: how long it takes would tell it, letter by letter.
        boolean opens = asked.matches()
            && MessageDigest.isEqual(asked.group(1).getBytes(StandardCharsets.US_ASCII), key.getBytes(StandardCharsets.US_ASCII));
        File film = opens ? file(Long.parseLong(asked.group(2)), asked.group(3)) : null;
        if (film == null) return nothing(404);

        long size = film.length();
        long from = 0;
        long to = size - 1;
        Matcher piece = RANGE.matcher(range == null ? "" : range.trim());
        // Another way to ask is no mistake: the whole film answers it.
        boolean isPiece = piece.matches() && piece.group(1).length() + piece.group(2).length() > 0;
        if (isPiece) {
            if (piece.group(1).isEmpty()) {
                from = Math.max(0, size - Long.parseLong(piece.group(2)));
            } else {
                from = Long.parseLong(piece.group(1));
                if (!piece.group(2).isEmpty()) to = Math.min(to, Long.parseLong(piece.group(2)));
            }
            if (from > to) {
                FilmRelay.Answer past = nothing(416);
                past.headers.put("Content-Range", "bytes */" + size);
                return past;
            }
        }
        FileInputStream body = new FileInputStream(film);
        body.getChannel().position(from);
        // Its server reads as many bytes as said here, and closes it.
        FilmRelay.Answer answer = new FilmRelay.Answer(isPiece ? 206 : 200, typeOf(film), to - from + 1, body);
        answer.headers.put("Accept-Ranges", "bytes");
        if (isPiece) answer.headers.put("Content-Range", "bytes " + from + "-" + to + "/" + size);
        return answer;
    }

    private static FilmRelay.Answer nothing(int status) {
        InputStream empty = new ByteArrayInputStream(new byte[0]);
        return new FilmRelay.Answer(status, "text/plain", 0, empty);
    }

    private static String extensionOf(File film) {
        return film.getName().substring(film.getName().lastIndexOf('.') + 1);
    }

    private static String typeOf(File film) {
        switch (extensionOf(film)) {
            case "mkv":
                return "video/x-matroska";
            case "webm":
                return "video/webm";
            case "ts":
            case "m2ts":
                return "video/mp2t";
            case "avi":
                return "video/x-msvideo";
            case "mov":
                return "video/quicktime";
            case "jpg":
                return "image/jpeg";
            case "png":
            case "gif":
            case "webp":
            case "avif":
                return "image/" + extensionOf(film);
            default:
                return "video/mp4";
        }
    }
}
