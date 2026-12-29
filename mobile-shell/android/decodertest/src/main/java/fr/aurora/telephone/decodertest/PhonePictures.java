package fr.aurora.telephone.decodertest;

import android.graphics.Bitmap;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;

import androidx.media3.common.text.Cue;
import androidx.media3.common.util.UnstableApi;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The subtitles that are pictures (a Blu-ray's, a DVD's), on now: each one a PNG, and its place on the disc's own
 * picture, as the PC's relay says them (`AudioRelaySubtitlePicture`). The page puts it on the film.
 */
@UnstableApi
final class PhonePictures {

    /** Lossless anyway. */
    private static final int QUALITY = 100;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable changed;
    /** Those on now, null while they are painted: a PNG of a whole width takes too long for the app's own thread. */
    private Map<Bitmap, Map<String, Object>> shown = new IdentityHashMap<>();
    /** Made with the first one: most films have none. */
    private ExecutorService painter;
    private int painted;

    /** `changed`: one is ready. */
    PhonePictures(Runnable changed) {
        this.changed = changed;
    }

    /** Those of `cues` that are ready; the others are painted, then `changed` says so. */
    List<Map<String, Object>> of(List<Cue> cues) {
        Map<Bitmap, Map<String, Object>> now = new IdentityHashMap<>();
        List<Map<String, Object>> out = new ArrayList<>();
        for (Cue cue : cues) {
            if (cue.bitmap == null || !(cue.size > 0) || !(cue.bitmapHeight > 0)) continue;
            Map<String, Object> ready = shown.get(cue.bitmap);
            if (ready != null) out.add(ready);
            else if (!shown.containsKey(cue.bitmap)) paint(cue);
            now.put(cue.bitmap, ready);
        }
        shown = now;
        return out;
    }

    void close() {
        shown = new IdentityHashMap<>();
        if (painter != null) painter.shutdownNow();
        painter = null;
    }

    private void paint(Cue cue) {
        if (painter == null) painter = Executors.newSingleThreadExecutor();
        Map<String, Object> picture = place(cue);
        painter.execute(() -> {
            ByteArrayOutputStream png = new ByteArrayOutputStream();
            cue.bitmap.compress(Bitmap.CompressFormat.PNG, QUALITY, png);
            picture.put("url", "data:image/png;base64," + Base64.encodeToString(png.toByteArray(), Base64.NO_WRAP));
            main.post(() -> {
                // Gone meanwhile, nobody waits for it.
                if (!shown.containsKey(cue.bitmap)) return;
                shown.put(cue.bitmap, picture);
                changed.run();
            });
        });
    }

    /** Media3 says it in shares of the disc's picture; its own size gives back the points. */
    private Map<String, Object> place(Cue cue) {
        int width = cue.bitmap.getWidth();
        int height = cue.bitmap.getHeight();
        int planeWidth = Math.round(width / cue.size);
        int planeHeight = Math.round(height / cue.bitmapHeight);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", ++painted);
        out.put("planeWidth", planeWidth);
        out.put("planeHeight", planeHeight);
        out.put("x", Math.round(cue.position * planeWidth));
        out.put("y", Math.round(cue.line * planeHeight));
        out.put("width", width);
        out.put("height", height);
        return out;
    }
}
