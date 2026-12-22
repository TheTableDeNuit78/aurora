package fr.aurora.telephone.ui;

import android.graphics.Rect;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;

import fr.aurora.telephone.R;

import java.util.Collections;
import java.util.List;

/**
 * Back, by gesture or by button (APK-MOBILE.md, 3.8, 3.9), in this order: what is open in the page (the
 * player's lock holds it there), the full screen, one step back, then the phone's home screen.
 *
 * Android asks before the gesture whether the app has a use for it. When it has none, the callback is
 * off: Android shows the home screen behind the finger and puts the app aside by itself, still open.
 */
final class PhoneBack extends PhonePart {
    private final OnBackPressedCallback callback = new OnBackPressedCallback(false) {
        @Override
        public void handleOnBackPressed() {
            back();
        }
    };
    private View root;
    /** Something is open in the page, and Back is for it ({@code takePhoneBack}, phone-app-back.ts). */
    private boolean taken;

    PhoneBack(MainActivity app) {
        super(app);
    }

    @Override
    void onCreate(Bundle saved) {
        root = app.findViewById(R.id.root);
        app.getOnBackPressedDispatcher().addCallback(app, callback);
    }

    private void back() {
        if (app.pageReady()) {
            // Which of the two, the page knows (phone.js).
            if (taken || app.fullscreen()) {
                app.tell("takeBack");
                return;
            }
            if (app.page().canGoBack()) {
                app.page().goBack();
                return;
            }
        }
        app.moveTaskToBack(true);
    }

    private void follow() {
        callback.setEnabled(app.pageReady() && (taken || app.fullscreen() || app.page().canGoBack()));
    }

    /** What the opening itself went through is no way back; the steps of a page opened again are ({@link Reopen}). */
    @Override
    void onPageReady() {
        if (!app.restored()) app.page().clearHistory();
        follow();
    }

    @Override
    void onHistory() {
        follow();
    }

    @Override
    void onFullscreen(boolean on) {
        follow();
    }

    @Override
    void onPage(WebView page) {
        forget();
    }

    @Override
    void onRendererGone(boolean crashed, boolean visible) {
        forget();
    }

    private void forget() {
        taken = false;
        callback.setEnabled(false);
        keepEdges(Collections.emptyList());
    }

    @Override
    boolean onOrder(String order, List<?> args) {
        switch (order) {
            case "takesBack":
                taken = !args.isEmpty() && Boolean.TRUE.equals(args.get(0));
                follow();
                return true;
            case "keepEdges":
                keepEdges(args);
                return true;
            default:
                return false;
        }
    }

    /**
     * Between these two heights of the page, a finger that starts at the edge is the page's, not Back:
     * the seek bar goes from one edge to the other (controls-phone-app.ts). No height: all is Back's.
     */
    private void keepEdges(List<?> heights) {
        if (heights.size() < 2 || !(heights.get(0) instanceof Number) || !(heights.get(1) instanceof Number)) {
            root.setSystemGestureExclusionRects(Collections.emptyList());
            return;
        }
        float scale = app.getResources().getDisplayMetrics().density;
        int page = pageTop();
        int top = page + Math.round(((Number) heights.get(0)).floatValue() * scale);
        int bottom = page + Math.round(((Number) heights.get(1)).floatValue() * scale);
        root.setSystemGestureExclusionRects(Collections.singletonList(new Rect(0, top, root.getWidth(), bottom)));
    }

    /** Where the page starts on the screen; a full-screen video takes it all. */
    private int pageTop() {
        if (app.fullscreen() || app.page() == null) return 0;
        int[] at = new int[2];
        app.page().getLocationInWindow(at);
        int page = at[1];
        root.getLocationInWindow(at);
        return page - at[1];
    }
}
