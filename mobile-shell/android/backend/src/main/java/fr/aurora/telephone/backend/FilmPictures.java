package fr.aurora.telephone.backend;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.MalformedURLException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** The pictures of a film's sheet, kept with it for the day without a network: which ones, where, and what is one. */
final class FilmPictures {

    /** The names of their files: no film ends so. */
    static final String NAME = "\\d{1,3}\\.(?:jpg|png|gif|webp|avif)";
    private static final int MAX_BYTES = 8 * 1024 * 1024;
    /** Some sites refuse an app they do not know: asked as a browser asks. */
    private static final String AGENT = "Mozilla/5.0 (Linux; Android 14)";

    private FilmPictures() {}

    /** Its poster, the one of its sheet, its backdrop and the still of an episode, as on the PC: each once. */
    static Set<String> of(Map<String, Object> asked) {
        Map<?, ?> sheet = in(asked, "metadataSnapshot");
        Set<String> all = new LinkedHashSet<>();
        for (Object one : new Object[] {asked.get("posterUrl"), sheet.get("posterUrl"), sheet.get("backdropUrl"), in(sheet, "episode").get("stillUrl")}) {
            String address = one instanceof String ? ((String) one).trim() : "";
            if (address.matches("(?i)https?://[^/?#].*")) all.add(address);
        }
        return all;
    }

    /** Where it is now: the page says with its film which sites moved, as it knows them (moved-picture-sites.ts). */
    static String now(String address, Map<String, Object> asked) {
        Object site = in(asked, "movedSites").get(siteOf(address));
        if (!(site instanceof String)) return address;
        int path = address.indexOf('/', address.indexOf("//") + 2);
        return site + (path < 0 ? "/" : address.substring(path));
    }

    /** « http://host:port », as a browser writes it: no capital, no default port. */
    static String siteOf(String address) {
        try {
            URL place = new URL(address);
            String site = place.getProtocol() + "://" + place.getHost().toLowerCase(Locale.ROOT);
            int port = place.getPort();
            return port < 0 || port == place.getDefaultPort() ? site : site + ":" + port;
        } catch (MalformedURLException e) {
            return address;
        }
    }

    /** Its bytes; null when its site answers, but with no picture. */
    static byte[] read(String address, FilmConnection.Opener opener) throws IOException {
        HttpURLConnection site = FilmConnection.open(address, null, AGENT, opener, any -> {});
        try {
            int status = site.getResponseCode();
            // It is unwell, not without this picture.
            if (status == 429 || status >= 500) throw new IOException("Status " + status);
            if (status != 200) return null;
            try (InputStream in = site.getInputStream()) {
                byte[] bytes = in.readNBytes(MAX_BYTES + 1);
                return bytes.length > MAX_BYTES || kindOf(bytes) == null ? null : bytes;
            }
        } finally {
            site.disconnect();
        }
    }

    /** By its first bytes, whatever its address says: a provider's web page answers 200 too. */
    static String kindOf(byte[] bytes) {
        String head = new String(bytes, 0, Math.min(12, bytes.length), StandardCharsets.ISO_8859_1);
        if (head.startsWith("\377\330\377")) return "jpg";
        if (head.startsWith("\211PNG")) return "png";
        if (head.startsWith("GIF8")) return "gif";
        if (head.startsWith("RIFF") && head.startsWith("WEBP", 8)) return "webp";
        if (head.startsWith("ftypavif", 4) || head.startsWith("ftypavis", 4)) return "avif";
        return null;
    }

    private static Map<?, ?> in(Map<?, ?> map, String name) {
        Object value = map.get(name);
        return value instanceof Map ? (Map<?, ?>) value : Collections.emptyMap();
    }
}
