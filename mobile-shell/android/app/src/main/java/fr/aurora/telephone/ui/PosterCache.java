package fr.aurora.telephone.ui;

import android.util.Log;
import android.webkit.WebView;

import androidx.webkit.HttpCache;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import fr.aurora.telephone.ShellApp;

/**
 * How many posters the phone keeps (APK-MOBILE.md, 3.23). Android gives a page 20 MB, half of them
 * taken by the page's own files: the posters would be downloaded again and again.
 */
final class PosterCache extends PhonePart {
    private static final long MB = 1024 * 1024;
    /** The prepared code of the page follows: Android gives it half of this. */
    private static final long KEPT_BYTES = 100 * MB;

    PosterCache(MainActivity app) {
        super(app);
    }

    /** Once the first screen is drawn: asking opens the cache, and Android remembers the answer. */
    @Override
    void onPageReady() {
        WebView page = app.page();
        if (page == null) return;
        // Android's WebView 151 and later; an older one keeps its own limit until it is updated.
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
            || !WebViewFeature.isFeatureSupported(WebViewFeature.HTTP_CACHE_MANAGER)) {
            Log.i(ShellApp.TAG, "posters kept: this WebView's own limit");
            return;
        }
        HttpCache cache = WebViewCompat.getProfile(page).getHttpCache();
        // Never less than what Android would give by itself.
        long wanted = Math.max(KEPT_BYTES, cache.getDefaultQuotaBytes());
        if (cache.getQuotaBytes() != wanted) cache.setQuotaBytes(wanted);
        Log.i(ShellApp.TAG, "posters kept: " + cache.getQuotaBytes() / MB + " MB");
    }
}
