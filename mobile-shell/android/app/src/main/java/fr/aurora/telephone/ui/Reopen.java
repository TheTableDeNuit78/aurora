package fr.aurora.telephone.ui;

import android.os.Bundle;

/** Where the page opens (APK-MOBILE.md, 3.14): where it was left, when Android closed the app meanwhile. */
final class Reopen extends PhonePart {
    private static final String STATE_URL = "url";

    /** Opened next, once. */
    private String next;
    /** Where the page was when the app was last hidden. */
    private String left;

    Reopen(MainActivity app) {
        super(app);
    }

    @Override
    void onCreate(Bundle saved) {
        if (saved != null) next = saved.getString(STATE_URL);
    }

    /** What to load: that page, if it is at this same address, else the first one. */
    String address(String base) {
        String url = next != null && next.startsWith(base) ? next : base;
        next = null;
        return url;
    }

    /** The app is hidden; null while the page was still opening. */
    void leaving(String url) {
        left = url;
    }

    @Override
    void onSave(Bundle out) {
        if (left != null) out.putString(STATE_URL, left);
    }

    /** It died in front of the user: that page may be what killed it, so the first one opens instead. */
    @Override
    void onRendererGone(boolean crashed, boolean visible) {
        if (visible) left = null;
    }
}
