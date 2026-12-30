package fr.aurora.telephone.ui;

import android.content.Intent;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.webkit.WebView;

import fr.aurora.telephone.Crashes;
import fr.aurora.telephone.R;
import fr.aurora.telephone.ShellApp;

import java.util.Collections;
import java.util.List;

/**
 * What to do once the app has closed by itself (APK-MOBILE.md, 3.15, 3.17, 3.27): a report to share, and
 * the way out when it closes again and again, on the error screen, where nothing needs the page.
 */
final class CrashScreen extends PhonePart {
    /** The report is being made: a second touch would open a second sheet. */
    private boolean sharing;

    CrashScreen(MainActivity app) {
        super(app);
    }

    @Override
    void onCreate(Bundle saved) {
        app.findViewById(R.id.error_share).setOnClickListener(v -> share());
        app.findViewById(R.id.error_images).setOnClickListener(v -> clearImages());
        app.findViewById(R.id.error_before).setOnClickListener(v -> app.onOrder("pageBefore", Collections.emptyList()));
    }

    /** It closes again and again: the error screen offers what may stop that. */
    void onLoop() {
        app.findViewById(R.id.error_images).setVisibility(View.VISIBLE);
        // Looking for it starts the server, which may be what closes the app.
        if (!ShellApp.diesAtStart()) offerPageBefore();
    }

    /** If there is one: known once the server was looked for, beside the screen ({@link ShellApp#pages}). */
    void offerPageBefore() {
        ((ShellApp) app.getApplication()).withServer(server -> {
            if (ShellApp.pages().hasBefore()) app.findViewById(R.id.error_before).setVisibility(View.VISIBLE);
        });
    }

    /** {@code shareReport}, {@code clearImages}: the page's own buttons. */
    @Override
    boolean onOrder(String order, List<?> args) {
        if (order.equals("shareReport")) share();
        else if (order.equals("clearImages")) clearImages();
        else return false;
        return true;
    }

    /** Android's own sheet: the report goes where the user sends it, and nowhere else. */
    private void share() {
        if (sharing) return;
        sharing = true;
        // Android counts files and bytes: up to a second, never on the screen's thread.
        new Thread(() -> {
            String figures = AppPage.figures(app);
            app.runOnUiThread(() -> {
                sharing = false;
                if (!app.isDestroyed()) share(figures);
            });
        }, "report").start();
    }

    private void share(String figures) {
        Intent report = new Intent(Intent.ACTION_SEND)
            .setType("text/plain")
            .putExtra(Intent.EXTRA_SUBJECT, app.getString(R.string.report_title))
            .putExtra(Intent.EXTRA_TEXT, report(figures));
        app.startActivity(Intent.createChooser(report, null));
    }

    /** No address, no account: what a crash or the page said went through DiagnosticRedactor. */
    private String report(String figures) {
        String page = app.lastPageError();
        String crash = Crashes.last(app);
        return Crashes.version(app) + ", " + Crashes.when(System.currentTimeMillis()) + "\n" + app.diagnostics() + "\n" + figures
            + (page == null ? "" : "\n\n" + app.getString(R.string.report_page_error) + "\n" + page)
            + (crash == null ? "" : "\n\n" + app.getString(R.string.report_crash) + "\n" + crash);
    }

    /** The posters and the page's own files; neither the accounts nor the lists are there. */
    private void clearImages() {
        WebView page = app.page();
        try {
            WebView any = page == null ? new WebView(app) : page; // one cache for all of them
            any.clearCache(true);
            if (page == null) any.destroy();
        } catch (RuntimeException e) { // Android's WebView is missing, off or being updated
            app.toast(app.getString(R.string.webview_unavailable));
            return;
        }
        Log.i(ShellApp.TAG, "images cleared");
        app.toast(app.getString(R.string.images_cleared));
    }
}
