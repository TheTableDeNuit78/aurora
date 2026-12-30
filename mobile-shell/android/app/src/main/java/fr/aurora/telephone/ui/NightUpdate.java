package fr.aurora.telephone.ui;

import android.annotation.SuppressLint;
import android.app.job.JobParameters;
import android.app.job.JobService;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import fr.aurora.telephone.Crashes;
import fr.aurora.telephone.Prefs;
import fr.aurora.telephone.R;
import fr.aurora.telephone.ShellApp;
import fr.aurora.telephone.server.TvShellServer;

import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * The provider's lists asked again at night (APK-MOBILE.md, 6.4): Android starts this once a day at most, on a
 * phone that charges, on a Wi-Fi not paid by the gigabyte, out of the user's hands; never at a fixed time. The
 * page does the work (phone-night.ts), for its lists live in its own storage: the app's page when it is there,
 * asleep ({@link Nights}), else one that nobody sees, gone as soon as it has said « nightDone ».
 *
 * Whatever ends it, the lists that came are kept, and the next night goes on from there. Why it ended is written
 * in the diagnostics of « L'app ». Everything here runs on the screen's thread.
 */
public final class NightUpdate extends JobService {
    /** Android may take the phone back at 10 minutes: ours ends before, and says so. */
    private static final long LIMIT_MS = 9 * 60_000L;

    static NightUpdate running;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private JobParameters job;
    /** The app, when its own page does the work; else {@link #page}, made for it. */
    Nights lent;
    private WebView page;

    @Override
    public boolean onStartJob(JobParameters parameters) {
        Nights open = Nights.open;
        boolean there = open != null && open.app.page() != null;
        Log.i(ShellApp.TAG, "night begins, " + (there ? "in the app's page" : "in a page of its own"));
        // Said before the page is asked: it may answer at once.
        job = parameters;
        running = this;
        lent = there ? open : null;
        String refused = there ? open.lendPage() : null;
        if (refused != null) {
            lent = null; // as it was: nothing to put back to sleep
            end(refused, false);
            return false;
        }
        handler.postDelayed(() -> end(getString(R.string.night_long), true), LIMIT_MS);
        if (!there) ShellApp.whenPageEngine(() -> ((ShellApp) getApplication()).withServer(this::openPage));
        return true;
    }

    /** The phone was unplugged, picked up, or left its Wi-Fi. False: not before the next night. */
    @Override
    public boolean onStopJob(JobParameters parameters) {
        end(getString(R.string.night_android, parameters.getStopReason()), false);
        return false;
    }

    // ------------------------------------------------------ a page nobody sees
    @SuppressLint("SetJavaScriptEnabled")
    private void openPage(TvShellServer server) {
        if (running != this) return;
        // Another port is another page, without his accounts (ShellApp.ensureServer).
        if (server == null || ShellApp.onFallbackPort() || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            end(getString(R.string.night_page), true);
            return;
        }
        try {
            page = new WebView(this);
        } catch (RuntimeException e) {
            Log.w(ShellApp.TAG, "no page tonight", e); // Android's WebView is missing, off or being updated
            end(getString(R.string.night_page), true);
            return;
        }
        WebSettings settings = page.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setLoadsImagesAutomatically(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        String origin = "http://127.0.0.1:" + server.port();
        page.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !request.getUrl().toString().startsWith(origin + "/");
            }

            /** Not handled, it would take the app with it. */
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                end(getString(R.string.night_page), true);
                return true;
            }
        });
        WebViewCompat.addWebMessageListener(page, "TvShell", Collections.singleton(origin), (view, message, source, isMainFrame, reply) -> {
            List<?> said = isMainFrame && message.getType() == WebMessageCompat.TYPE_STRING ? TvShellBridge.read(message.getData()) : null;
            if (said == null || page == null) return;
            if (said.get(0).equals("nightReady")) page.evaluateJavascript("AuroraPhone.receive('night',[])", null);
            else if (said.get(0).equals("notice")) Notices.show(this, said.subList(1, said.size()));
            else if (said.get(0).equals("nightDone")) done(said.subList(1, said.size()));
        });
        CookieManager.getInstance().setCookie(server.baseUrl(), server.pageCookie());
        page.resumeTimers(); // a page of the app put to sleep, then gone, left them paused for all
        page.loadUrl(server.baseUrl() + "night");
    }

    // ------------------------------------------------------------- the end
    /** In the words of provider-night.ts; nothing: the page could not even begin. */
    void done(List<?> args) {
        Map<?, ?> did = !args.isEmpty() && args.get(0) instanceof Map ? (Map<?, ?>) args.get(0) : Collections.emptyMap();
        int due = count(did, "due");
        String result = !did.containsKey("due") ? getString(R.string.night_page)
            : due == 0 ? getString(R.string.night_fresh)
            : getString(count(did, "silent") > 0 ? R.string.night_silent : R.string.night_lists, count(did, "came"), due);
        end(result, true);
    }

    private static int count(Map<?, ?> did, String name) {
        Object value = did.get(name);
        return value instanceof Number ? ((Number) value).intValue() : 0;
    }

    /** @param ours false when Android already knows: it ends it itself, or is told so as it starts it. */
    void end(String why, boolean ours) {
        if (running != this) return;
        running = null;
        handler.removeCallbacksAndMessages(null);
        Log.i(ShellApp.TAG, "night update: " + why);
        new Prefs(this).setNight(getString(R.string.night_last, Crashes.when(System.currentTimeMillis()), why));
        if (lent != null) lent.takePageBack();
        lent = null;
        if (page != null) page.destroy();
        page = null;
        if (ours) jobFinished(job, false);
    }
}
