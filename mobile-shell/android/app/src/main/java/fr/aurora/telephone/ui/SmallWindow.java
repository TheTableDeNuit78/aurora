package fr.aurora.telephone.ui;

import android.app.AppOpsManager;
import android.app.PictureInPictureParams;
import android.content.pm.PackageManager;
import android.graphics.Rect;
import android.os.Bundle;
import android.util.Log;
import android.util.Rational;
import android.webkit.WebView;

import java.util.List;
import java.util.Map;

import fr.aurora.telephone.Prefs;
import fr.aurora.telephone.R;
import fr.aurora.telephone.ShellApp;

/**
 * The small window over the other apps (APK-MOBILE.md, 3.12 and 4.27): by its button in the player, or by itself
 * when the user leaves with a video there, in pause too (Hugo, 23 Dec 2026): not one a call paused, nor one that
 * is over. Android shrinks the whole app: the page then shows its video alone (phone.js). Its buttons are those
 * of {@link MediaButtons}.
 */
final class SmallWindow extends PhonePart {
    /** Android refuses a shape past 2.39 to 1, lying or standing; a wider film keeps its black bars. */
    private static final double WIDEST = 2.38;

    private Prefs prefs;
    private boolean able;
    /** The player's video: { width, height } of its picture, { x, y, w, h } of its place, playing, and ended. */
    private Map<?, ?> video;
    private boolean call;
    /** The player's lock is closed ({@link #hold}). */
    private boolean held;

    SmallWindow(MainActivity app) {
        super(app);
    }

    @Override
    void onCreate(Bundle saved) {
        prefs = new Prefs(app);
        able = app.getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
        follow();
    }

    @Override
    boolean onOrder(String order, List<?> args) {
        Object said = args.isEmpty() ? null : args.get(0);
        switch (order) {
            case "video":
                video = said instanceof Map ? (Map<?, ?>) said : null;
                follow();
                return true;
            case "smallWindow":
                open();
                return true;
            case "smallWindowEmpty":
                // As if the user had put it away: the app stays, out of sight.
                if (app.isInPictureInPictureMode()) app.moveTaskToBack(true);
                return true;
            case "smallWindowAuto":
                prefs.setSmallWindowAuto(Boolean.TRUE.equals(said));
                follow();
                return true;
            default:
                return false;
        }
    }

    @Override
    void onPage(WebView page) {
        forget();
    }

    @Override
    void onRendererGone(boolean crashed, boolean visible) {
        forget();
    }

    /** Answered, it takes the screen: the film it paused does not come over it. */
    @Override
    void onCall(boolean on) {
        call = on;
        follow();
    }

    private void forget() {
        video = null;
        follow();
    }

    /**
     * {@link PhoneLock} holds the phone by it: whatever he chose for this window, Home opens it, and Aurora comes
     * back from there.
     *
     * @return false when it cannot open: nothing to show, or refused in Android's own settings of the app.
     */
    boolean hold(boolean on) {
        held = on;
        follow();
        return able && video != null && app.getSystemService(AppOpsManager.class).unsafeCheckOpNoThrow(
            AppOpsManager.OPSTR_PICTURE_IN_PICTURE, app.getApplicationInfo().uid, app.getPackageName()) == AppOpsManager.MODE_ALLOWED;
    }

    @Override
    void onSmallWindow(boolean on) {
        app.tell("smallWindow", on);
    }

    /** Android decides alone at the moment the user leaves: it is told beforehand. */
    private void follow() {
        if (!able) return;
        try {
            app.setPictureInPictureParams(params());
        } catch (RuntimeException e) { // a shape this phone refuses: no small window rather than no app
            Log.w(ShellApp.TAG, "small window: " + e.getMessage());
        }
    }

    private void open() {
        boolean opened = false;
        try {
            opened = able && video != null && app.enterPictureInPictureMode(params());
        } catch (RuntimeException e) {
            Log.w(ShellApp.TAG, "small window: " + e.getMessage());
        }
        if (!opened) app.toast(app.getString(R.string.small_window_blocked));
    }

    private PictureInPictureParams params() {
        PictureInPictureParams.Builder params = new PictureInPictureParams.Builder()
            .setSeamlessResizeEnabled(true)
            .setAutoEnterEnabled(video != null && (held ? !call
                : prefs.smallWindowAuto() && (is("playing") || !call && !is("ended"))));
        if (video == null) return params.build();
        double shape = said("width") / Math.max(1, said("height"));
        shape = Math.max(1 / WIDEST, Math.min(WIDEST, shape));
        return params
            .setAspectRatio(new Rational((int) Math.round(shape * 1000), 1000))
            .setSourceRectHint(place())
            .build();
    }

    /** Where the video is on the screen: the window grows out of it. A full-screen one starts at the corner. */
    private Rect place() {
        int[] page = new int[2];
        if (!app.fullscreen() && app.page() != null) app.page().getLocationInWindow(page);
        double scale = app.getResources().getDisplayMetrics().density;
        int left = page[0] + (int) Math.round(said("x") * scale);
        int top = page[1] + (int) Math.round(said("y") * scale);
        return new Rect(left, top, left + (int) Math.round(said("w") * scale), top + (int) Math.round(said("h") * scale));
    }

    private boolean is(String name) {
        return Boolean.TRUE.equals(video.get(name));
    }

    private double said(String name) {
        Object value = video.get(name);
        return value instanceof Number ? ((Number) value).doubleValue() : 0;
    }
}
