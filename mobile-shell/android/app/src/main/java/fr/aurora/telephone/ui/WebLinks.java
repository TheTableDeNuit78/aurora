package fr.aurora.telephone.ui;

import android.content.Intent;
import android.net.Uri;
import android.util.Log;

import fr.aurora.telephone.R;
import fr.aurora.telephone.ShellApp;
import fr.aurora.telephone.backend.YouTubeVideo;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * An address outside the app: Android gives it to the app that takes it (YouTube), or to the
 * browser. A link touched in the page, « openLink » when the page itself needs it, or « openTrailer »:
 * a trailer YouTube does not play in a page.
 */
final class WebLinks extends PhonePart {
    /** The page YouTube makes for a phone: half the weight of the one for a computer. */
    private static final String YOUTUBE_VIDEO = "https://m.youtube.com/watch?v=";
    /** A phone, not which one. */
    private static final String A_PHONE =
        "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
    /** Nothing known by then: the trailer opens, like any other address. */
    private static final int ANSWER_LIMIT_MS = 4000;

    private boolean visible;

    WebLinks(MainActivity app) {
        super(app);
    }

    @Override
    void onStart() {
        visible = true;
    }

    @Override
    void onStop() {
        visible = false;
    }

    @Override
    boolean onOrder(String order, List<?> args) {
        if (order.equals("openTrailer")) {
            if (args.size() == 2 && args.get(0) instanceof String && args.get(1) instanceof String) {
                openTrailer(Uri.parse((String) args.get(0)), Uri.parse((String) args.get(1)));
            }
            return true;
        }
        if (!order.equals("openLink")) return false;
        if (args.size() == 1 && args.get(0) instanceof String) open(Uri.parse((String) args.get(0)));
        return true;
    }

    /**
     * Refused to our page, a trailer its owner keeps to YouTube plays there; one blocked in this country
     * plays nowhere, and YouTube's app loads it without end. YouTube's own page tells one from the other:
     * the blocked one gives way to the title's other trailers.
     */
    private void openTrailer(Uri video, Uri others) {
        String id = video.isHierarchical() ? video.getQueryParameter("v") : null;
        new Thread(() -> {
            boolean lost = id != null && playsNowhere(id);
            app.runOnUiThread(() -> {
                if (!visible) return; // gone elsewhere meanwhile: nothing jumps in front
                if (lost) app.toast(app.getString(R.string.trailer_lost));
                open(lost ? others : video);
            });
        }, "trailer").start();
    }

    private static boolean playsNowhere(String id) {
        HttpURLConnection youtube = null;
        try {
            long until = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(ANSWER_LIMIT_MS);
            youtube = (HttpURLConnection) new URL(YOUTUBE_VIDEO + Uri.encode(id)).openConnection();
            youtube.setConnectTimeout(ANSWER_LIMIT_MS);
            youtube.setReadTimeout(ANSWER_LIMIT_MS);
            youtube.setRequestProperty("User-Agent", A_PHONE);
            try (InputStream page = youtube.getInputStream()) {
                String said = YouTubeVideo.status(page, until);
                Log.i(ShellApp.TAG, "YouTube says of the trailer: " + said);
                return YouTubeVideo.playsNowhere(said);
            }
        } catch (IOException | RuntimeException e) {
            Log.w(ShellApp.TAG, "YouTube does not say if it plays the trailer: " + e.getClass().getSimpleName());
            return false;
        } finally {
            if (youtube != null) youtube.disconnect();
        }
    }

    /** http(s) only; any other scheme goes nowhere. */
    void open(Uri uri) {
        String scheme = uri.getScheme();
        if (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme)) {
            Log.w(ShellApp.TAG, "blocked navigation to scheme " + scheme);
            return;
        }
        try {
            app.startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (RuntimeException e) {
            app.toast(app.getString(R.string.cannot_open_link));
        }
    }
}
