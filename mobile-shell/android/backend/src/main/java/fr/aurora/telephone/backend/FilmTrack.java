package fr.aurora.telephone.backend;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.zip.DataFormatException;
import java.util.zip.Inflater;

/** What a Matroska film says of one of its tracks. */
final class FilmTrack {

    static final int PICTURES = 1;
    static final int SOUND = 2;
    static final int SUBTITLE = 17;

    private static final int NUMBER = 0xD7;
    private static final int KIND = 0x83;
    private static final int CODEC = 0x86;
    private static final int SETUP = 0x63A2;
    private static final int TITLE = 0x536E;
    private static final int LANGUAGE = 0x22B59C;
    /** « fr-CA »: said by the newer films, and more precise. */
    private static final int FULL_LANGUAGE = 0x22B59D;
    /** How its packets are pressed: mkvmerge presses a DVD's subtitles. */
    private static final int ENCODINGS = 0x6D80;
    private static final int ENCODING = 0x6240;
    private static final int SCOPE = 0x5032;
    private static final int PRESSED = 0x5034;
    private static final int METHOD = 0x4254;
    private static final int REMOVED = 0x4255;
    private static final int ZLIB = 0;
    private static final int SAME_START = 3;
    /** No subtitle is longer: a damaged one would ask for gigabytes. */
    private static final int LONGEST = 4 * 1024 * 1024;

    final int kind;
    final long number;
    final String codec;
    final byte[] setup;
    /** False: encrypted, or pressed in a way nobody uses any more. */
    final boolean readable;
    private final String title;
    private final String language;
    private final boolean pressed;
    private final byte[] start;

    private FilmTrack(byte[] film, Matroska track) {
        int kind = 0;
        long number = 0;
        String codec = "";
        byte[] setup = new byte[0];
        String title = "";
        // What the format says of a track that names none.
        String language = "eng";
        String full = "";
        boolean readable = true;
        boolean pressed = false;
        boolean setupToo = false;
        byte[] start = new byte[0];
        for (long at = track.body; at < track.end; ) {
            Matroska part = track.inside(film, at);
            if (part == null) {
                kind = 0;
                break;
            }
            if (part.id == KIND) kind = (int) value(film, part);
            if (part.id == NUMBER) number = value(film, part);
            if (part.id == CODEC) codec = text(film, part);
            if (part.id == SETUP) setup = bytes(film, part);
            if (part.id == TITLE) title = text(film, part);
            if (part.id == LANGUAGE) language = text(film, part);
            if (part.id == FULL_LANGUAGE) full = text(film, part);
            if (part.id == ENCODINGS && part.length() > 0) {
                Matroska one = part.inside(film, part.body);
                Matroska how = one == null ? null : child(film, one, PRESSED);
                // Two ways one over the other, or a key: nobody writes a subtitle so.
                if (one == null || one.id != ENCODING || one.end != part.end || how == null) readable = false;
                else {
                    Matroska method = child(film, how, METHOD);
                    Matroska removed = child(film, how, REMOVED);
                    Matroska scope = child(film, one, SCOPE);
                    long way = method == null ? ZLIB : value(film, method);
                    pressed = way == ZLIB;
                    if (way == SAME_START && removed != null) start = bytes(film, removed);
                    readable = pressed || way == SAME_START;
                    setupToo = scope != null && (value(film, scope) & 2) != 0;
                }
            }
            at = part.end;
        }
        this.kind = kind;
        this.number = number;
        this.codec = codec;
        this.title = title;
        this.language = (full.isEmpty() ? language : full).replaceAll("^und$", "");
        this.pressed = pressed;
        this.start = start;
        byte[] said = setupToo && readable ? unpacked(setup) : setup;
        this.setup = said == null ? new byte[0] : said;
        this.readable = readable;
    }

    /** Its kind is 0 when it is broken. */
    static FilmTrack in(byte[] film, Matroska track) {
        return new FilmTrack(film, track);
    }

    /** As the page reads those of the PC ({@code AudioRelayAudioTrack}, {@code AudioRelaySubtitleTrack}). */
    Map<String, Object> said(int index) {
        Map<String, Object> said = Json.object();
        said.put("index", index);
        said.put("language", language);
        said.put("title", title);
        return said;
    }

    /** A packet as its codec reads it; null when it is broken. */
    byte[] unpacked(byte[] packet) {
        if (!pressed) return join(start, packet);
        Inflater inflater = new Inflater();
        try {
            inflater.setInput(packet);
            ByteArrayOutputStream out = new ByteArrayOutputStream(4 * packet.length);
            byte[] piece = new byte[8192];
            while (!inflater.finished()) {
                int read = inflater.inflate(piece);
                if (read == 0 && !inflater.finished() || out.size() > LONGEST) return null;
                out.write(piece, 0, read);
            }
            return out.toByteArray();
        } catch (DataFormatException broken) {
            return null;
        } finally {
            inflater.end();
        }
    }

    private static byte[] join(byte[] first, byte[] then) {
        if (first.length == 0) return then;
        byte[] out = new byte[first.length + then.length];
        System.arraycopy(first, 0, out, 0, first.length);
        System.arraycopy(then, 0, out, first.length, then.length);
        return out;
    }

    private static Matroska child(byte[] film, Matroska of, int id) {
        for (long at = of.body; at < of.end; ) {
            Matroska part = of.inside(film, at);
            if (part == null) return null;
            if (part.id == id) return part;
            at = part.end;
        }
        return null;
    }

    private static byte[] bytes(byte[] film, Matroska part) {
        byte[] out = new byte[part.length()];
        System.arraycopy(film, part.body, out, 0, out.length);
        return out;
    }

    private static long value(byte[] film, Matroska part) {
        return Matroska.value(film, part.body, part.length());
    }

    /** A text may end with zeros, that are not of it. */
    private static String text(byte[] film, Matroska part) {
        return new String(film, part.body, part.length(), StandardCharsets.UTF_8).replaceAll("\0.*$", "").trim();
    }
}
