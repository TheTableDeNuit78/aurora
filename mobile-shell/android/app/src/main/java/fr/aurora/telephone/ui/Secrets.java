package fr.aurora.telephone.ui;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.net.Uri;
import android.os.Build;
import android.os.PersistableBundle;
import android.util.Log;
import android.view.View;

import fr.aurora.telephone.R;
import fr.aurora.telephone.ShellApp;

import java.util.Arrays;
import java.util.List;

/**
 * The accounts' passwords (APK-MOBILE.md, 3.30): the address of a film carries one, and so does the screen
 * that lists the accounts. Screenshots still work everywhere.
 */
final class Secrets extends PhonePart {
    /** Comptes and Sauvegarde: the recent apps show them blank, and so does a shared screen (Android 15, 3.60). */
    private static final List<String> BLANK = Arrays.asList("/workspace/sources", "/workspace/settings/backup");

    private boolean blank;

    Secrets(MainActivity app) {
        super(app);
    }

    /** {@code copySecret}: an address the page copies (phone.js). */
    @Override
    boolean onOrder(String order, List<?> args) {
        if (!order.equals("copySecret")) return false;
        if (!args.isEmpty() && args.get(0) instanceof String) copy((String) args.get(0));
        return true;
    }

    /** Android's bubble then shows dots in its place, and no keyboard offers it. */
    private void copy(String address) {
        ClipData copied = ClipData.newPlainText("", address);
        PersistableBundle said = new PersistableBundle();
        said.putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true);
        copied.getDescription().setExtras(said);
        try {
            app.getSystemService(ClipboardManager.class).setPrimaryClip(copied);
        } catch (RuntimeException e) {
            Log.w(ShellApp.TAG, "address not copied (" + e.getClass().getSimpleName() + ")");
        }
    }

    @Override
    void onPageReady() {
        follow();
    }

    @Override
    void onHistory() {
        follow();
    }

    private void follow() {
        String address = app.page() == null ? null : app.page().getUrl();
        boolean secret = address != null && BLANK.contains(Uri.parse(address).getPath());
        app.setRecentsScreenshotEnabled(!secret);
        if (secret == blank || Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) return;
        blank = secret;
        // The frame, not the page: Android's web engine says it of its own view, for the fields it knows.
        View frame = app.findViewById(R.id.page);
        frame.setContentSensitivity(secret ? View.CONTENT_SENSITIVITY_SENSITIVE : View.CONTENT_SENSITIVITY_AUTO);
        Log.i(ShellApp.TAG, "blank on a shared screen: " + frame.isContentSensitive());
    }
}
