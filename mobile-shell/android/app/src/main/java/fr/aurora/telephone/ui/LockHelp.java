package fr.aurora.telephone.ui;

import android.app.AlertDialog;
import android.content.ComponentName;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.provider.Settings;
import android.util.Log;

import fr.aurora.telephone.R;
import fr.aurora.telephone.ShellApp;

/**
 * {@link LockService} is switched on by the user alone, in Android's settings: what it does, the way there,
 * and the way round Android's first « no » to an app that does not come from the Play Store. Our own screen
 * in those settings can be opened by Android only: the list is, on our line.
 */
final class LockHelp {
    /** Android's settings light up the line of this name (SettingsActivity.EXTRA_FRAGMENT_ARG_KEY). */
    private static final String LINE = ":settings:fragment_args_key";
    private static final String LINE_IN = ":settings:show_fragment_args";
    /**
     * Switched on, our service is looked for this often, this many times: half a minute. A slow phone starts
     * it late, and Android's own question, once asked, stays over the film whatever our service does then.
     */
    private static final long START_MS = 200;
    private static final int START_TIMES = 150;

    private final MainActivity app;
    private final Handler handler;
    private final Runnable runs;
    private final Runnable without;
    /** What to do once back from Android's settings. */
    private Runnable then;

    /**
     * @param handler emptied with the screen
     * @param runs    switched on, our service has started
     * @param without « Pas maintenant », or it never starts
     */
    LockHelp(MainActivity app, Handler handler, Runnable runs, Runnable without) {
        this.app = app;
        this.handler = handler;
        this.runs = runs;
        this.without = without;
    }

    void explain() {
        show(R.string.lock_title, R.string.lock_message, R.string.lock_open_settings, this::openSettings);
    }

    void openSettings() {
        boolean wasOn = TouchHold.switchedOn(app);
        String ours = new ComponentName(app, LockService.class).flattenToString();
        Bundle line = new Bundle();
        line.putString(LINE, ours);
        leave(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).putExtra(LINE, ours).putExtra(LINE_IN, line), () -> {
            if (!wasOn) back(START_TIMES);
        });
    }

    /** Come back fast, the user is there before our service: a short wait, and no « refused ». */
    private void back(int looks) {
        if (TouchHold.runs(app)) {
            app.toast(app.getString(R.string.lock_ready));
            runs.run();
        } else if (!TouchHold.switchedOn(app)) {
            show(R.string.lock_refused_title, R.string.lock_refused_message, R.string.lock_app_info, this::openAppInfo);
        } else if (looks > 0) {
            handler.postDelayed(() -> back(looks - 1), START_MS);
        } else {
            without.run();
        }
    }

    /** « Autoriser les paramètres restreints » is there only once Android has said no. */
    private void openAppInfo() {
        leave(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", app.getPackageName(), null)),
            this::explain);
    }

    void onStart() {
        Runnable back = then;
        then = null;
        if (back != null) back.run();
    }

    private void leave(Intent to, Runnable back) {
        try {
            // Not the user going home: the film would open its small window over the settings.
            app.startActivity(to.addFlags(Intent.FLAG_ACTIVITY_NO_USER_ACTION));
            then = back;
        } catch (RuntimeException e) { // a phone without that screen
            Log.w(ShellApp.TAG, "lock: settings", e);
            without.run();
        }
    }

    private void show(int title, int message, int yes, Runnable go) {
        new AlertDialog.Builder(app)
            .setTitle(title)
            .setMessage(message)
            .setPositiveButton(yes, (dialog, which) -> go.run())
            .setNegativeButton(R.string.lock_not_now, (dialog, which) -> without.run())
            .setOnCancelListener(dialog -> without.run())
            .show();
    }
}
