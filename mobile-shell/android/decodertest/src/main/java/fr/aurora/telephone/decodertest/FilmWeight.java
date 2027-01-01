package fr.aurora.telephone.decodertest;

import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.HttpUtil;

import java.util.List;
import java.util.Map;

/**
 * What a film weighs, for the page to know what it asks of the line, and to say whose fault a stutter is, « ton internet »
 * or « ton fournisseur »: it counts what its own player's decoders took, and here it has none. Told on Media3's thread,
 * read on the app's.
 */
@UnstableApi
final class FilmWeight {

    private final boolean channel;
    private volatile long bytes;
    private volatile long heard;

    FilmWeight(boolean channel) {
        this.channel = channel;
    }

    /** A film: all of it, wherever it is asked from; 0 when its provider does not say. */
    void opened(Map<String, List<String>> answer) {
        heard++;
        if (channel) {
            bytes = 0;
            return;
        }
        String part = null;
        String length = null;
        for (Map.Entry<String, List<String>> header : answer.entrySet()) {
            if (header.getValue().isEmpty()) continue;
            if ("Content-Range".equalsIgnoreCase(header.getKey())) part = header.getValue().get(0);
            if ("Content-Length".equalsIgnoreCase(header.getKey())) length = header.getValue().get(0);
        }
        bytes = Math.max(0, part == null ? HttpUtil.getContentLength(length, null) : HttpUtil.getDocumentSize(part));
    }

    /** A channel has no end: what came of it since it opened. */
    void came(int more) {
        heard += more;
        if (channel) bytes += more;
    }

    long bytes() {
        return bytes;
    }

    /**
     * It rises each time its provider says anything, its answers and its bytes: before a picture, nothing else tells the page a
     * slow one from one that stays silent. Two of its pieces at once may lose some of it: only that it rises is read.
     */
    long heard() {
        return heard;
    }
}
