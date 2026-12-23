package fr.aurora.telephone.ui;

import android.content.Intent;
import android.net.Uri;
import android.util.Log;

import fr.aurora.telephone.R;
import fr.aurora.telephone.ShellApp;

import java.util.List;

/**
 * An address outside the app: Android gives it to the app that takes it (YouTube), or to the
 * browser. A link touched in the page, or « openLink » when the page itself needs it: a trailer that
 * may only play on YouTube.
 */
final class WebLinks extends PhonePart {
    WebLinks(MainActivity app) {
        super(app);
    }

    @Override
    boolean onOrder(String order, List<?> args) {
        if (!order.equals("openLink")) return false;
        if (args.size() == 1 && args.get(0) instanceof String) open(Uri.parse((String) args.get(0)));
        return true;
    }

    /** http(s) only; any other scheme goes nowhere. */
    void open(Uri uri) {
        String scheme = uri.getScheme();
        if (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme)) {
            Log.w(ShellApp.TAG, "blocked navigation to scheme " + scheme);
            return;
        }
        try {
            app.startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (RuntimeException e) {
            app.toast(app.getString(R.string.cannot_open_link));
        }
    }
}
