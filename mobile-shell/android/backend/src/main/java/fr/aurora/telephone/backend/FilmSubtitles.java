package fr.aurora.telephone.backend;

import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * The subtitles inside a film the page reads through the app: the phone's browser shows none of them (Fight Club, its
 * French ones a DVD's pictures). Read as the film goes by ({@link FilmBlocks}), so ahead of the picture and without a
 * connection more, and told as the PC tells those of a film it relays ({@code AudioRelaySubtitlesUpdate}): the page
 * asks for the lines since the last ones, then for each picture as it shows.
 */
final class FilmSubtitles {

    private static final int FILM = 0x1A45DFA3;
    private static final int SEGMENT = 0x18538067;
    private static final int ABOUT = 0x1549A966;
    /** How many nanoseconds the film's clock counts by. */
    private static final int TICK = 0x2AD7B1;
    private static final int TRACKS = 0x1654AE6B;
    private static final int TRACK = 0xAE;
    /** A line that never says when it goes. */
    private static final double UNSAID_SECONDS = 5;
    /** The oldest go first: a jump back reads them again. */
    private static final int KEPT_BYTES = 32 * 1024 * 1024;
    /** Never the same for two films: the page keeps a picture by its address. */
    private static final AtomicInteger PICTURES = new AtomicInteger();

    private static final class Picture {
        final int id = PICTURES.incrementAndGet();
        final FilmTrack track;
        /** As the film has it; null once its room was given to newer ones. */
        byte[] packet;

        Picture(FilmTrack track) {
            this.track = track;
        }
    }

    private final int keptBytes;
    private final double tickSeconds;
    /** Those that can be shown, by the number their packets carry. */
    private final Map<Long, FilmTrack> byNumber = new HashMap<Long, FilmTrack>();
    private final Map<FilmTrack, Integer> places = new HashMap<FilmTrack, Integer>();
    private final Map<FilmTrack, DvdPicture.Disc> discs = new HashMap<FilmTrack, DvdPicture.Disc>();
    private final List<Object> said = Json.array();
    /** There are some, and none can be shown: the menu says so. */
    private boolean otherPicturesOnly;
    /** Every line in the order it came: the page counts them. Kept as written: 2.4 times lighter than their maps. */
    private final List<Object> lines = Json.array();
    private final Set<String> texts = new HashSet<String>();
    private final Map<String, Picture> pictures = new HashMap<String, Picture>();
    private final Map<Integer, Picture> byId = new HashMap<Integer, Picture>();
    /** Those with their packet, the oldest first. */
    private final Set<Picture> full = new LinkedHashSet<Picture>();
    private long bytes;

    private FilmSubtitles(byte[] film, Matroska tracks, long tick, int keptBytes) {
        this.keptBytes = keptBytes;
        tickSeconds = tick / 1e9;
        int place = 0;
        boolean others = false;
        for (long at = tracks.body; at < tracks.end; ) {
            Matroska part = tracks.inside(film, at);
            if (part == null) break;
            at = part.end;
            FilmTrack track = part.id == TRACK ? FilmTrack.in(film, part) : null;
            if (track == null || track.kind != FilmTrack.SUBTITLE) continue;
            Map<String, Object> one = track.said(place);
            boolean dvd = track.codec.equals("S_VOBSUB");
            if (track.readable && (dvd || isText(track))) {
                if (dvd) {
                    one.put("picture", "dvd");
                    discs.put(track, new DvdPicture.Disc(track.setup));
                }
                byNumber.put(track.number, track);
                places.put(track, place);
                said.add(one);
            } else others = true;
            place++;
        }
        otherPicturesOnly = others && said.isEmpty();
    }

    static FilmSubtitles in(byte[] film, int read) {
        return in(film, read, KEPT_BYTES);
    }

    /** @return null when the film's start does not say its tracks. */
    static FilmSubtitles in(byte[] film, int read, int keptBytes) {
        long tick = 1_000_000;
        for (long at = 0; at < read; ) {
            Matroska part = Matroska.at(film, (int) at, read);
            if (part == null || !part.valid || (at == 0) != (part.id == FILM)) return null;
            if (part.id == SEGMENT) {
                at = part.body;
                continue;
            }
            if (part.end > read) return null;
            if (part.id == TRACKS) return new FilmSubtitles(film, part, tick, keptBytes);
            if (part.id == ABOUT) tick = tickOf(film, part, tick);
            at = part.end;
        }
        return null;
    }

    private static long tickOf(byte[] film, Matroska about, long unsaid) {
        for (long at = about.body; at < about.end; ) {
            Matroska part = about.inside(film, at);
            if (part == null) return unsaid;
            if (part.id == TICK) return Math.max(1, Matroska.value(film, part.body, part.length()));
            at = part.end;
        }
        return unsaid;
    }

    /** None to show: the film goes by unread. */
    boolean isEmpty() {
        return byNumber.isEmpty();
    }

    /** The one whose packets carry this number; null: not a subtitle, or not one that can be shown. */
    FilmTrack track(long number) {
        return byNumber.get(number);
    }

    /** A packet went by, at {@code at} on the film's clock; {@code lasts}: -1 when the film does not say it. */
    synchronized void add(FilmTrack track, long at, long lasts, byte[] packet) {
        int place = places.get(track);
        double seconds = at * tickSeconds;
        double length = lasts > 0 ? lasts * tickSeconds : 0;
        String key = place + " " + at;
        if (discs.containsKey(track)) {
            Picture picture = pictures.get(key);
            if (picture == null) {
                picture = told(track, place, seconds, length, packet);
                if (picture == null) return;
                pictures.put(key, picture);
                byId.put(picture.id, picture);
            }
            keep(picture, packet);
            return;
        }
        byte[] text = track.unpacked(packet);
        String line = text == null ? "" : textOf(track, new String(text, StandardCharsets.UTF_8));
        // Read again after a jump, or empty.
        if (line.isEmpty() || !texts.add(key + " " + line)) return;
        lines.add(new Json.Raw(Json.write(line(place, seconds, seconds + (length > 0 ? length : UNSAID_SECONDS), line))));
    }

    /** @return null when there is nothing to see in it. */
    private Picture told(FilmTrack track, int place, double seconds, double length, byte[] packet) {
        byte[] unpacked = track.unpacked(packet);
        DvdPicture drawn = unpacked == null ? null : DvdPicture.in(unpacked);
        if (drawn == null) return null;
        double start = seconds + drawn.startSeconds();
        double end = length > 0 ? seconds + length : drawn.endSeconds() > 0 ? seconds + drawn.endSeconds() : start + UNSAID_SECONDS;
        if (end <= start) return null;
        Picture picture = new Picture(track);
        DvdPicture.Disc disc = discs.get(track);
        Map<String, Object> where = Json.object();
        where.put("id", picture.id);
        where.put("planeWidth", disc.width);
        where.put("planeHeight", disc.height);
        where.put("x", drawn.x);
        where.put("y", drawn.y);
        where.put("width", drawn.width);
        where.put("height", drawn.height);
        Map<String, Object> line = line(place, start, end, "");
        line.put("picture", where);
        lines.add(new Json.Raw(Json.write(line)));
        return picture;
    }

    private void keep(Picture picture, byte[] packet) {
        if (picture.packet != null) return;
        picture.packet = packet;
        full.add(picture);
        bytes += packet.length;
        for (Iterator<Picture> oldest = full.iterator(); bytes > keptBytes && full.size() > 1; ) {
            Picture gone = oldest.next();
            oldest.remove();
            bytes -= gone.packet.length;
            gone.packet = null;
        }
    }

    private static Map<String, Object> line(int place, double start, double end, String text) {
        Map<String, Object> line = Json.object();
        line.put("track", place);
        line.put("startSeconds", start);
        line.put("endSeconds", end);
        line.put("text", text);
        return line;
    }

    /** The tracks, and the lines that came since {@code after}: what {@code next} said the last time. */
    synchronized String since(int after) {
        int from = Math.max(0, Math.min(after, lines.size()));
        Map<String, Object> update = Json.object();
        update.put("tracks", said);
        if (otherPicturesOnly) update.put("pictureSubtitlesOnly", true);
        update.put("cues", lines.subList(from, lines.size()));
        update.put("next", lines.size());
        return Json.write(update);
    }

    /** @return null when it is not kept (any more). */
    byte[] png(int id) {
        FilmTrack track;
        byte[] packet;
        synchronized (this) {
            Picture picture = byId.get(id);
            if (picture == null || picture.packet == null) return null;
            track = picture.track;
            packet = picture.packet;
        }
        return DvdPicture.in(track.unpacked(packet)).png(discs.get(track));
    }

    private static boolean isText(FilmTrack track) {
        return track.codec.startsWith("S_TEXT/") || isStyled(track);
    }

    /** SubStation Alpha: a line's words come after its style, its margins… */
    private static boolean isStyled(FilmTrack track) {
        return track.codec.matches("S_(TEXT/)?(ASS|SSA)");
    }

    /** As a page's own subtitles (WebVTT) say it: only bold, italic and underlined. */
    private static String textOf(FilmTrack track, String said) {
        String text = said.replaceAll("\0.*$", "").replace("\r", "");
        if (isStyled(track)) {
            String[] parts = text.split(",", 9);
            // A drawing, not words.
            if (parts.length < 9 || parts[8].matches("(?s).*\\{[^}]*\\\\p[1-9].*")) return "";
            text = parts[8].replaceAll("\\\\[Nn]", "\n").replace("\\h", " ");
        }
        return text.replaceAll("\\{\\\\[^}]*\\}", "").replaceAll("(?i)<(?!/?[biu]>)/?[a-z][^>]*>", "").replaceAll("\n{2,}", "\n").trim();
    }
}
