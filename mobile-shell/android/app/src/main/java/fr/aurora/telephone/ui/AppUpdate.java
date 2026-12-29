package fr.aurora.telephone.ui;

import android.app.AlertDialog;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.webkit.WebView;

import fr.aurora.telephone.Prefs;
import fr.aurora.telephone.R;
import fr.aurora.telephone.ShellApp;
import fr.aurora.telephone.backend.PageStore;
import fr.aurora.telephone.backend.SignedUpdate;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.PublicKey;
import java.security.cert.CertificateFactory;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * A newer app, or a newer page alone (APK-MOBILE.md, 3.4). Soon after it starts, then once an hour at most,
 * the app reads {@code aurora.json} on GitHub ({@link SignedUpdate}).
 *
 * <p>The page replaces itself: downloaded beside, it opens with the next page the app makes, never under the
 * one that is open ({@link PageStore}). The app is only offered: the browser downloads it, Android installs
 * it. An app able to install others, come from elsewhere than its store, is one Google blocks.
 */
final class AppUpdate extends PhonePart {

    /** In the manifest: GitHub, or the computer that runs the simulated phone (build.gradle). */
    private static final String ADDRESS = "aurora.update";

    /** The opening and its images come first. */
    private static final long LOOK_DELAY_MS = 10_000;
    private static final long LOOK_EVERY_MS = 3_600_000;
    /** No network, or nothing readable: asked again when the app comes back, this much later. */
    private static final long LOOK_AGAIN_MS = 300_000;
    /** A new page that has not started by then never will: a page opens in 2 s. */
    private static final long START_LIMIT_MS = 12_000;
    /** Hidden this long, the app may open the newer page as it comes back. */
    private static final long LONG_HIDDEN_MS = 1_800_000;
    private static final long OFFER_EVERY_MS = 86_400_000;
    private static final int ANSWER_LIMIT_MS = 20_000;
    private static final int NEWS_LIMIT = 64 * 1024;

    private static final ExecutorService NET = Executors.newSingleThreadExecutor();
    /** Of the app, not of its screen: another screen does not ask again. On the screen's thread only. */
    private static long nextLookAt;
    private static SignedUpdate newerApp;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable look = this::look;
    private final Runnable notStarted = this::openPageBefore;
    private boolean visible;
    private long hiddenAt;
    /** The page being opened has never been seen to start. */
    private boolean trial;
    private AlertDialog offer;

    AppUpdate(MainActivity app) {
        super(app);
    }

    // ------------------------------------------------------- a page on trial
    /** The one moment the page may change: this one has asked for nothing yet. */
    @Override
    void onPage(WebView page) {
        trial = ShellApp.pages().choose();
        if (trial) followTrial();
    }

    /** Its time runs only in front of the user. */
    private void followTrial() {
        handler.removeCallbacks(notStarted);
        ShellApp.pages().opening(visible);
        if (visible) handler.postDelayed(notStarted, START_LIMIT_MS);
    }

    @Override
    void onPageReady() {
        if (!trial) return;
        endTrial();
        ShellApp.pages().started();
        Log.i(ShellApp.TAG, "page " + ShellApp.pages().shownVersion() + " started: it stays");
    }

    @Override
    boolean onPageStuck() {
        return openPageBefore();
    }

    /** False when the page open has proven itself: another one would change nothing. */
    private boolean openPageBefore() {
        if (!giveUpTrial()) return false;
        app.load();
        return true;
    }

    /** The page's process died: the activity makes another page, the one before if this one was on trial. */
    @Override
    void onRendererGone(boolean crashed, boolean inFront) {
        if (crashed || inFront) giveUpTrial();
        else endTrial(); // Android took a hidden page's memory back
    }

    private boolean giveUpTrial() {
        if (!trial) return false;
        endTrial();
        Log.w(ShellApp.TAG, "page " + ShellApp.pages().shownVersion() + " did not start: the one before opens");
        ShellApp.pages().failed();
        return true;
    }

    private void endTrial() {
        trial = false;
        handler.removeCallbacks(notStarted);
    }

    /** {@code pageBefore}, from « L'app » or the error screen. A new screen: the page opens where it was. */
    @Override
    boolean onOrder(String order, List<?> args) {
        if (!order.equals("pageBefore")) return false;
        if (ShellApp.pages().goBack()) {
            Log.i(ShellApp.TAG, "back to page " + ShellApp.pages().shownVersion() + ", the user asked");
            app.recreate();
        }
        return true;
    }

    // ------------------------------------------------------- hidden, and back
    @Override
    void onStart() {
        visible = true;
        handler.postDelayed(look, LOOK_DELAY_MS);
        if (trial) {
            followTrial();
        } else if (hiddenAt != 0 && SystemClock.elapsedRealtime() - hiddenAt >= LONG_HIDDEN_MS && ShellApp.pages().waiting()) {
            // A new screen: the page opens where it was (Reopen).
            whenNothingPlays(app::recreate);
        }
    }

    @Override
    void onStop() {
        visible = false;
        hiddenAt = app.page() == null ? 0 : SystemClock.elapsedRealtime();
        handler.removeCallbacks(look);
        if (trial) followTrial();
    }

    @Override
    void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (offer != null) offer.dismiss();
    }

    /** No player in the page, not even paused. */
    private void whenNothingPlays(Runnable then) {
        if (!visible || !app.pageReady()) return;
        app.page().evaluateJavascript("!document.querySelector('video,audio')", free -> {
            if ("true".equals(free) && visible && app.pageReady()) then.run();
        });
    }

    // -------------------------------------------------------------- the look
    /** Even when the page does not open: what repairs it may be there. */
    private void look() {
        long now = SystemClock.elapsedRealtime();
        PageStore pages = ShellApp.pages();
        if (pages == null || now < nextLookAt) {
            offerApp();
            return;
        }
        nextLookAt = now + LOOK_EVERY_MS;
        Context context = app.getApplicationContext();
        // A page that does not open is repaired on any network.
        boolean broken = app.errorShown();
        NET.execute(() -> {
            try {
                SignedUpdate news = SignedUpdate.read(readNews(context), ownKey(context));
                if (pages.wants(news) && (broken || !PhoneNetwork.heavyWaits(context))) {
                    try (InputStream page = open(news.pageUrl)) {
                        pages.take(news, page);
                    }
                    Log.i(ShellApp.TAG, "page " + news.version + " is here, for the next opening");
                }
                app.runOnUiThread(() -> onNews(news));
            } catch (Exception e) { // whatever it is, the app goes on with what it has
                Log.w(ShellApp.TAG, "no newer Aurora: " + e);
                app.runOnUiThread(() -> nextLookAt = SystemClock.elapsedRealtime() + LOOK_AGAIN_MS);
            }
        });
    }

    private void onNews(SignedUpdate news) {
        newerApp = ShellApp.pages().fits(news) ? null : news;
        if (app.isDestroyed()) return;
        if (visible && app.errorShown() && ShellApp.pages().waiting()) app.recreate();
        else offerApp();
    }

    private static String readNews(Context context) throws IOException, PackageManager.NameNotFoundException {
        String address = context.getPackageManager().getApplicationInfo(context.getPackageName(),
            PackageManager.ApplicationInfoFlags.of(PackageManager.GET_META_DATA)).metaData.getString(ADDRESS);
        try (InputStream news = open(address)) {
            return new String(news.readNBytes(NEWS_LIMIT), StandardCharsets.UTF_8);
        }
    }

    private static InputStream open(String address) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        connection.setConnectTimeout(ANSWER_LIMIT_MS);
        connection.setReadTimeout(ANSWER_LIMIT_MS);
        connection.setUseCaches(false);
        connection.setRequestProperty("User-Agent", "Aurora"); // not the phone's model
        int status = connection.getResponseCode();
        if (status == HttpURLConnection.HTTP_OK) return connection.getInputStream();
        connection.disconnect();
        throw new IOException("answer " + status);
    }

    /** Of the key that signed this very app: a trial app believes the trial key, ours only ours. */
    private static PublicKey ownKey(Context context) throws Exception {
        PackageInfo own = context.getPackageManager().getPackageInfo(context.getPackageName(),
            PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES));
        byte[] certificate = own.signingInfo.getApkContentsSigners()[0].toByteArray();
        return CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(certificate)).getPublicKey();
    }

    // ------------------------------------------------------- the app, offered
    /** Once a day at most, and never over a player; over the error screen, it is the way out of it. */
    private void offerApp() {
        if (newerApp == null) return;
        long left = new Prefs(app).nextAppOffer() - System.currentTimeMillis();
        if (left > 0 && left <= OFFER_EVERY_MS) return; // further away, the phone's clock was changed
        if (visible && app.errorShown()) showOffer();
        else whenNothingPlays(this::showOffer);
    }

    private void showOffer() {
        if (newerApp == null || offer != null || app.isFinishing()) return;
        Uri address = Uri.parse(newerApp.appUrl);
        new Prefs(app).setNextAppOffer(System.currentTimeMillis() + OFFER_EVERY_MS);
        offer = new AlertDialog.Builder(app)
            .setTitle(R.string.update_title)
            .setMessage(R.string.update_message)
            .setPositiveButton(R.string.update_download, (dialog, which) -> new WebLinks(app).open(address))
            .setNegativeButton(R.string.update_later, null)
            .setOnDismissListener(dialog -> offer = null)
            .show();
    }
}
