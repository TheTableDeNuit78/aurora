package fr.aurora.telephone.ui;

import android.content.res.Configuration;
import android.webkit.WebView;

/**
 * The page's text follows the phone's own font size (APK-MOBILE.md, 3.36), changed while the app is
 * open too. The letters and their lines alone: a box keeps its size, and so does an icon.
 */
final class TextSize extends PhonePart {
    /** Every screen was looked at up to this size; past it, Android goes to 200 and words would be cut. */
    private static final int LARGEST_PERCENT = 130;

    TextSize(MainActivity app) {
        super(app);
    }

    @Override
    void onPage(WebView page) {
        follow(page, app.getResources().getConfiguration());
    }

    @Override
    void onConfigurationChanged(Configuration configuration) {
        WebView page = app.page();
        if (page != null) follow(page, configuration);
    }

    private static void follow(WebView page, Configuration phone) {
        page.getSettings().setTextZoom(Math.min(LARGEST_PERCENT, Math.round(phone.fontScale * 100)));
    }
}
