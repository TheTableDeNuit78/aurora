package fr.aurora.telephone.ui;

import android.app.ActivityManager;
import android.app.AlertDialog;
import android.app.usage.NetworkStats;
import android.app.usage.NetworkStatsManager;
import android.app.usage.StorageStats;
import android.app.usage.StorageStatsManager;
import android.app.usage.UsageStatsManager;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Debug;
import android.os.Process;
import android.os.SystemClock;
import android.os.storage.StorageManager;
import android.provider.Settings;
import android.text.format.Formatter;
import android.util.Log;
import android.webkit.CookieManager;
import android.webkit.WebStorage;

import androidx.webkit.WebStorageCompat;
import androidx.webkit.WebViewFeature;

import fr.aurora.telephone.Crashes;
import fr.aurora.telephone.Prefs;
import fr.aurora.telephone.R;
import fr.aurora.telephone.ShellApp;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * « L'app », a section of the page's own settings (APK-MOBILE.md, 3.16): what Aurora takes on the phone,
 * how it is doing, and the few settings the app keeps itself. « Gérer l'espace », in Android's settings,
 * opens it instead of erasing everything. All of it stays on the phone; what Android does not tell is
 * left out, and the page then has no line for it.
 */
final class AppPage extends PhonePart {
    private static final String ADDRESS = "/workspace/settings/phone-app";
    /** MainActivity's second name in the manifest. */
    private static final String MANAGE_SPACE = ".ManageSpace";

    private Prefs prefs;
    /** Asked for by « Gérer l'espace » while the page was not there yet. */
    private boolean wanted;

    AppPage(MainActivity app) {
        super(app);
    }

    // ------------------------------------------------------ « Gérer l'espace »
    @Override
    void onCreate(Bundle saved) {
        prefs = new Prefs(app);
        // The error screen has it too: there, « Gérer l'espace » leads to a page that does not open.
        app.findViewById(R.id.error_clear).setOnClickListener(v -> confirmClear());
        // Made again by Android, the app comes back where it was, not where it was once asked for.
        if (saved == null) onNewIntent(app.getIntent());
    }

    @Override
    void onNewIntent(Intent intent) {
        ComponentName asked = intent == null ? null : intent.getComponent();
        if (asked == null || !asked.getClassName().endsWith(MANAGE_SPACE)) return;
        wanted = true;
        if (app.pageReady()) show();
    }

    @Override
    void onPageReady() {
        if (wanted) show();
    }

    /** One step more in the page, as a link would: Back returns to what was there. */
    private void show() {
        wanted = false;
        app.js("if(location.pathname!=='" + ADDRESS + "'){history.pushState(null,'','" + ADDRESS + "');"
            + "dispatchEvent(new PopStateEvent('popstate',{state:null}))}");
    }

    // -------------------------------------------------------------- the orders
    @Override
    boolean onOrder(String order, List<?> args) {
        switch (order) {
            case "askApp":
                // Android counts files and bytes: up to a second, never on the screen's thread.
                new Thread(() -> {
                    Map<String, Object> state = state();
                    app.runOnUiThread(() -> app.tell("appState", state));
                }, "app-state").start();
                return true;
            case "setApp":
                if (args.size() == 2) set(String.valueOf(args.get(0)), args.get(1));
                return true;
            case "clearData":
                confirmClear();
                return true;
            case "openBattery":
                openBattery();
                return true;
            case "makeRoom":
                if (!args.isEmpty() && args.get(0) instanceof Number) makeRoom(((Number) args.get(0)).longValue());
                return true;
            default:
                return false;
        }
    }

    private void set(String name, Object value) {
        switch (name) {
            case "otherPlayer":
                prefs.setPromptExternalOnError(Boolean.TRUE.equals(value));
                break;
            case "player":
                prefs.setExternalPlayerPackage(value instanceof String ? (String) value : null);
                break;
            case "webDebug":
                prefs.setWebDebug(Boolean.TRUE.equals(value));
                app.applyWebDebug();
                break;
            default:
                Log.w(ShellApp.TAG, "setting nobody knows: " + name);
        }
    }

    // --------------------------------------------------------------- the state
    /** In the words of settings-phone-app-section.component.ts. */
    private Map<String, Object> state() {
        Map<String, Object> state = new LinkedHashMap<>();
        state.put("version", Crashes.version(app));
        state.put("diagnostics", app.diagnostics());
        state.put("pageBefore", ShellApp.pages().hasBefore());
        state.put("heldBack", heldBack());
        putFigures(app, state);
        state.put("smallWindow", prefs.smallWindowAuto());
        state.put("otherPlayer", prefs.promptExternalOnError());
        state.put("wifiOnly", prefs.wifiOnly());
        state.put("webDebug", prefs.webDebug());
        List<Object> players = new ArrayList<>();
        String chosen = ""; // one that is gone: asked each time
        for (ExternalPlayer.Candidate candidate : ExternalPlayer.installedPlayers(app)) {
            Map<String, Object> player = new LinkedHashMap<>();
            player.put("id", candidate.packageName);
            player.put("label", candidate.label);
            players.add(player);
            if (candidate.packageName.equals(prefs.externalPlayerPackage())) chosen = candidate.packageName;
        }
        state.put("players", players);
        state.put("player", chosen);
        return state;
    }

    private static void putFigures(Context app, Map<String, Object> state) {
        state.put("openedAt", System.currentTimeMillis() - (SystemClock.elapsedRealtime() - Process.getStartElapsedRealtime()));
        // The app's own: the page's process is Android's, and what it takes is not told.
        state.put("memory", Debug.getPss() * 1024);
        putSpace(app, state);
        putNetwork(app, state, "wifi", ConnectivityManager.TYPE_WIFI);
        putNetwork(app, state, "mobile", ConnectivityManager.TYPE_MOBILE);
    }

    /** The same ones in words, for the report (3.60); « ? » for what Android does not tell. */
    static String figures(Context app) {
        Map<String, Object> state = new LinkedHashMap<>();
        putFigures(app, state);
        return app.getString(R.string.report_figures, Crashes.when((Long) state.get("openedAt")), size(app, state, "memory"),
            size(app, state, "appBytes"), size(app, state, "dataBytes"), size(app, state, "imageBytes"),
            size(app, state, "wifiBytes"), size(app, state, "wifiHiddenBytes"),
            size(app, state, "mobileBytes"), size(app, state, "mobileHiddenBytes"));
    }

    private static String size(Context app, Map<String, Object> state, String name) {
        Object bytes = state.get(name);
        return bytes == null ? "?" : Formatter.formatShortFileSize(app, (Long) bytes);
    }

    private static void putSpace(Context app, Map<String, Object> state) {
        try {
            StorageStats space = app.getSystemService(StorageStatsManager.class)
                .queryStatsForPackage(StorageManager.UUID_DEFAULT, app.getPackageName(), Process.myUserHandle());
            state.put("appBytes", space.getAppBytes());
            // The images are the cache, which Android counts among the data too.
            state.put("dataBytes", Math.max(0, space.getDataBytes() - space.getCacheBytes()));
            state.put("imageBytes", space.getCacheBytes());
        } catch (Exception e) { // not told on this phone
            Log.w(ShellApp.TAG, "space taken not known (" + e.getClass().getSimpleName() + ")");
        }
    }

    /**
     * This month's, both ways; apart, what was taken neither on the screen nor playing (3.60): Android counts a
     * sound that goes on, its card shown, as the app being used. An app may ask for its own without any permission.
     * Without an end: Android counts by two hours, and up to now would leave out the two that are not over.
     */
    private static void putNetwork(Context app, Map<String, Object> state, String name, int network) {
        long month = LocalDate.now().withDayOfMonth(1).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli();
        NetworkStatsManager counts = app.getSystemService(NetworkStatsManager.class);
        try {
            long used = bytes(counts.queryDetailsForUidTagState(network, null, month, Long.MAX_VALUE, Process.myUid(),
                NetworkStats.Bucket.TAG_NONE, NetworkStats.Bucket.STATE_FOREGROUND));
            // Asked last: what comes in between is counted hidden, never less than nothing.
            long all = bytes(counts.queryDetailsForUid(network, null, month, Long.MAX_VALUE, Process.myUid()));
            state.put(name + "Bytes", all);
            state.put(name + "HiddenBytes", Math.max(0, all - used));
        } catch (RuntimeException e) { // not told on this phone
            Log.w(ShellApp.TAG, name + " not known (" + e.getClass().getSimpleName() + ")");
        }
    }

    private static long bytes(NetworkStats taken) {
        try (taken) {
            long bytes = 0;
            NetworkStats.Bucket part = new NetworkStats.Bucket();
            while (taken.getNextBucket(part)) bytes += part.getRxBytes() + part.getTxBytes();
            return bytes;
        }
    }

    // -------------------------------------------------------- the battery (6.8)
    /**
     * The phone keeps Aurora from working once it is closed: neither the night's update nor a download
     * goes on. A maker's own list (Samsung's « veille profonde ») must answer the first one too (Android's
     * CDD, C-1-6); its milder one is Android's « restricted » bucket.
     */
    private boolean heldBack() {
        return app.getSystemService(ActivityManager.class).isBackgroundRestricted()
            || app.getSystemService(UsageStatsManager.class).getAppStandbyBucket() >= UsageStatsManager.STANDBY_BUCKET_RESTRICTED;
    }

    /** Samsung's list « jamais en veille », at the address it gives to apps; else Aurora's own page in Android's settings. */
    private void openBattery() {
        Intent samsung = new Intent("com.samsung.android.sm.ACTION_OPEN_CHECKABLE_LISTACTIVITY")
            .setPackage("com.samsung.android.lool").putExtra("activity_type", 2);
        Intent own = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", app.getPackageName(), null));
        for (Intent page : new Intent[] {samsung, own}) {
            try {
                app.startActivity(page);
                return;
            } catch (ActivityNotFoundException | SecurityException e) { // not a Samsung, or one without it
                Log.w(ShellApp.TAG, "no such page: " + page.getAction());
            }
        }
    }

    // -------------------------------------------------- « Faire de la place »
    /** Android's own page, told how much a film waits for (6.3); the page of the app asks again once he is back. */
    private void makeRoom(long bytes) {
        try {
            app.startActivity(new Intent(StorageManager.ACTION_MANAGE_STORAGE)
                .putExtra(StorageManager.EXTRA_UUID, StorageManager.UUID_DEFAULT)
                .putExtra(StorageManager.EXTRA_REQUESTED_BYTES, bytes));
        } catch (ActivityNotFoundException | SecurityException e) { // a phone that has its own
            app.startActivity(new Intent(Settings.ACTION_INTERNAL_STORAGE_SETTINGS));
        }
    }

    // ------------------------------------------------ « Effacer les données »
    /** Always asked by Android's own window: nothing in the page can answer it. */
    private void confirmClear() {
        new AlertDialog.Builder(app)
            .setTitle(R.string.reset_title)
            .setMessage(R.string.reset_message)
            .setPositiveButton(R.string.reset_confirm, (dialog, which) -> clear())
            .setNegativeButton(R.string.external_prompt_cancel, null)
            .show();
    }

    /** The page goes first: alive, it could write back what is being erased. Then a new one opens. */
    private void clear() {
        app.dropPage();
        prefs.reset();
        Runnable done = () -> {
            app.toast(app.getString(R.string.reset_done));
            if (!app.isDestroyed()) app.recreate();
        };
        try {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.DELETE_BROWSING_DATA)) {
                WebStorageCompat.deleteBrowsingData(WebStorage.getInstance(), done);
                return;
            }
            WebStorage.getInstance().deleteAllData();
            CookieManager.getInstance().removeAllCookies(null);
            CookieManager.getInstance().flush();
        } catch (RuntimeException e) { // Android's WebView is missing, off or being updated
            Log.w(ShellApp.TAG, "data not erased", e);
            app.toast(app.getString(R.string.webview_unavailable));
            app.recreate();
            return;
        }
        done.run();
    }
}
