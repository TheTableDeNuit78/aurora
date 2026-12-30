package fr.aurora.telephone.ui;

import android.content.pm.ActivityInfo;
import android.content.pm.PackageInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.os.Bundle;
import android.view.OrientationEventListener;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsets.Type;
import android.view.WindowInsetsController;
import android.webkit.WebView;

import java.util.List;

import fr.aurora.telephone.R;

/**
 * The screen: which way it stands, what Android shows over it, and the room around the page
 * (APK-MOBILE.md, 3.7, 3.10, 3.32). One state at a time, all of it set in {@link #apply}:
 *
 *   the page              upright; the time in sight, over the page or the page under it
 *   the big player        turns with the phone, if the phone may turn; the time gone
 *   a full-screen video   lying down, on either side; nothing of Android's
 *   the player's lock     as it stands, however the phone is held; nothing of Android's ({@link PhoneLock})
 *
 * The page is never told to load again, nor resized, for any of it: a film goes on.
 */
final class PhoneScreen extends PhonePart {
    /** What the page may be asked to keep clear of, one kind at a time: a mask would mix their sizes. */
    private static final int[] EDGES = {
        Type.statusBars(), Type.navigationBars(), Type.captionBar(), Type.systemOverlays(), Type.displayCutout(),
    };

    /**
     * From this version on, the page hears by itself of Android's bars, of the camera's hole and of the
     * keyboard (developer.android.com, « Understand window insets in WebView »).
     */
    private static final int HEARING_ENGINE = 144;

    private View root;
    private View frame;
    /**
     * How the phone is held, listened to only while {@link #standing}. A new one each time: it never says
     * the same angle twice in a row, so a phone kept upright would not be heard the second time.
     */
    private OrientationEventListener held;
    /** An older engine tells the page nothing: the app then keeps all the room itself. */
    private boolean pageHears = true;
    /**
     * The page keeps the time's room itself, its images behind it (`shareTop`, phone.js): what it said
     * last, and what is done. Said again by each page: one read again finds the screen as it left it.
     */
    private boolean topSaid;
    private boolean pageTop;
    /** The page's big player is there (`tellPhoneApp`, mini-player-phone-app.ts). */
    private boolean player;
    private boolean fullscreen;
    /**
     * Out of a full-screen video, the screen stands up even if the phone still lies down: it turns
     * with the phone again once that one has been held upright (as in Chrome, controls-orientation.ts).
     */
    private boolean standing;
    private boolean locked;

    PhoneScreen(MainActivity app) {
        super(app);
    }

    @Override
    void onCreate(Bundle saved) {
        root = app.findViewById(R.id.root);
        frame = app.findViewById(R.id.page);
        app.getWindow().setDecorFitsSystemWindows(false); // as Android 15 and newer always do
        frame.setOnApplyWindowInsetsListener((view, insets) -> room(insets));
        apply();
    }

    /** A new page has no player yet, whatever the one before it said. */
    @Override
    void onPage(WebView page) {
        pageHears = engineVersion() >= HEARING_ENGINE;
        forget();
    }

    @Override
    void onRendererGone(boolean crashed, boolean visible) {
        forget();
    }

    private static int engineVersion() {
        PackageInfo engine = WebView.getCurrentWebViewPackage();
        try {
            return Integer.parseInt(engine.versionName.split("\\.")[0]);
        } catch (RuntimeException e) {
            return HEARING_ENGINE; // no name, or not a number: not Google's, taken for a new one
        }
    }

    private void forget() {
        player = false;
        fullscreen = false;
        standing = false;
        apply();
    }

    @Override
    boolean onOrder(String order, List<?> args) {
        boolean on = !args.isEmpty() && Boolean.TRUE.equals(args.get(0));
        if (order.equals("top")) topSaid = on;
        else if (order.equals("player")) {
            player = on;
            if (!player) standing = false;
        } else return false;
        // Not under the big player lying down: the page is then as wide as a tablet's, and stands up
        // again as it was; asked in between, its picture would move twice.
        if (!(player && lying())) pageTop = topSaid;
        apply();
        return true;
    }

    private boolean lying() {
        return app.getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
    }

    /** The player's lock, closed or open. */
    void lock(boolean on) {
        locked = on;
        apply();
    }

    @Override
    void onFullscreen(boolean on) {
        fullscreen = on;
        standing = !on && player;
        apply();
    }

    /** Turned, split or resized: the room around the page is no longer the same. */
    @Override
    void onConfigurationChanged(Configuration configuration) {
        frame.requestApplyInsets();
    }

    @Override
    void onStart() {
        apply();
    }

    /** Hidden, the app listens to nothing. */
    @Override
    void onStop() {
        listen(false);
    }

    private void listen(boolean on) {
        if (on == (held != null)) return;
        if (!on) {
            held.disable();
            held = null;
            return;
        }
        held = new OrientationEventListener(app) {
            @Override
            public void onOrientationChanged(int degrees) {
                if (degrees == ORIENTATION_UNKNOWN || (degrees > 30 && degrees < 330)) return;
                standing = false;
                apply();
            }
        };
        held.enable();
    }

    private void apply() {
        boolean dark = player || fullscreen;
        app.setRequestedOrientation(locked ? ActivityInfo.SCREEN_ORIENTATION_LOCKED
            : fullscreen ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            : player && !standing ? ActivityInfo.SCREEN_ORIENTATION_USER
            : ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        listen(standing);
        // Under the hidden time, the player's own black.
        root.setBackgroundColor(dark ? Color.BLACK : app.getColor(R.color.aurora_page));
        WindowInsetsController bars = app.getWindow().getInsetsController();
        if (bars != null) {
            bars.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            if (dark) bars.hide(Type.statusBars());
            else bars.show(Type.statusBars());
            // The big player keeps the bar at the bottom: without it Android drops the first Back
            // gesture, the one that makes the player small. Locked, no Back is wanted, and without that bar
            // the first gesture towards Home is dropped too.
            if (fullscreen || locked) bars.hide(Type.navigationBars());
            else bars.show(Type.navigationBars());
        }
        frame.requestApplyInsets();
    }

    /**
     * The room at the top and on the sides is kept here, by the app, or by the page, never by both:
     * what is kept here is told to the page as zero. The top is the page's where it says so, its
     * images behind the time; the bottom and the keyboard are always its own (its bar at the bottom;
     * the part of it in sight shrinks by itself).
     *
     * The size asked for « whatever is hidden »: the page does not move when the time comes and goes.
     */
    private WindowInsets room(WindowInsets shown) {
        WindowInsets insets = shown;
        if (locked && !fullscreen) {
            // The bar at the bottom is away, its room stays: closing the lock moves nothing.
            insets = new WindowInsets.Builder(shown).setInsets(Type.navigationBars(),
                shown.getInsetsIgnoringVisibility(Type.navigationBars())).build();
        }
        if (pageHears && player && lying()) {
            // The picture takes the whole width; the page keeps its buttons out of the camera's hole.
            frame.setPadding(0, 0, 0, 0);
            return insets;
        }
        Insets kept = Insets.max(insets.getInsetsIgnoringVisibility(Type.systemBars()),
            insets.getInsets(Type.displayCutout()));
        int bottom = pageHears ? 0 : Math.max(kept.bottom, insets.getInsets(Type.ime()).bottom);
        int top = pageHears && pageTop ? kept.top : 0;
        frame.setPadding(kept.left, kept.top - top, kept.right, bottom);
        // Set to zero, not « consumed »: the page would never hear of the keyboard, nor of its leaving.
        WindowInsets.Builder told = new WindowInsets.Builder(insets);
        for (int edge : EDGES) {
            told.setInsets(edge, pageHears ? Insets.of(0, top, 0, insets.getInsets(edge).bottom) : Insets.NONE);
        }
        if (!pageHears) told.setInsets(Type.ime(), Insets.NONE);
        return told.build();
    }
}
