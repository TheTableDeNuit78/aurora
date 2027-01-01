package fr.aurora.telephone.ui;

import android.content.Intent;
import android.content.res.Configuration;
import android.os.Bundle;
import android.webkit.WebView;

import java.util.List;

/**
 * One subject of the app (the screen, Back, the small window…), in a class of its own.
 * {@link MainActivity} holds the page and calls every part at each step below, on the UI thread; a
 * part overrides what it needs. A part speaks to the page with {@link MainActivity#tell} and hears
 * from it in {@link #onOrder}: neither the activity nor the bridge changes for a new order.
 */
abstract class PhonePart {
    protected final MainActivity app;

    PhonePart(MainActivity app) {
        this.app = app;
    }

    /** The activity exists, its waiting picture too; the page does not yet. */
    void onCreate(Bundle saved) {
    }

    /** A page was just made; nothing is loaded in it. Another one may follow in the same activity. */
    void onPage(WebView page) {
    }

    /** The page has drawn its first screen. */
    void onPageReady() {
    }

    /**
     * The page did not start: too long, or a file its engine cannot read.
     *
     * @return true when this part opens another one: nothing is said then.
     */
    boolean onPageStuck() {
        return false;
    }

    /** The page went one step on, or back: its own screens, not only whole pages. */
    void onHistory() {
    }

    /** Something plays in the page, or nothing does any more. */
    void onPlaying(boolean playing) {
    }

    /** The phone rings, or a call goes on; or none does any more. Heard while the app can be seen. */
    void onCall(boolean on) {
    }

    /** The page's video takes the whole screen, or gives it back. */
    void onFullscreen(boolean on) {
    }

    /** The app can be seen again: the page is already awake. */
    void onStart() {
    }

    /** The app cannot be seen any more (another app, the screen off): the page is being put to sleep. */
    void onStop() {
    }

    /** Leaving by Android's Home or the recent apps, just before the app is covered. */
    void onUserLeaveHint() {
    }

    /** The app is in its small window, or back from it. The page keeps playing meanwhile. */
    void onSmallWindow(boolean on) {
    }

    /** The app has the keys, or something of Android's over it took them: the recent apps, its notifications. */
    void onWindowFocus(boolean on) {
    }

    /** Turned, resized or split: the page is never reloaded for it. */
    void onConfigurationChanged(Configuration configuration) {
    }

    /** The phone is hot or short of battery, or no longer ({@link CalmMode}). */
    void onCalm(boolean on) {
    }

    /** The app, already open, is asked for again: its icon, or « Gérer l'espace » ({@code .ui.ManageSpace}). */
    void onNewIntent(Intent intent) {
    }

    /** What to keep if Android closes the app while it is hidden. */
    void onSave(Bundle out) {
    }

    /** Android's process that draws the page died; {@code visible}: in front of the user. */
    void onRendererGone(boolean crashed, boolean visible) {
    }

    void onDestroy() {
    }

    /**
     * An order of the page the activity does not carry out itself: {@code AuroraPhone.tell(order, …)}.
     *
     * @return true when it was this part's.
     */
    boolean onOrder(String order, List<?> args) {
        return false;
    }
}
