package fr.aurora.telephone.ui;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.util.Log;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import fr.aurora.telephone.ShellApp;

import java.io.IOException;
import java.util.Collections;
import java.util.List;

/**
 * « Partager » to Aurora (APK-MOBILE.md, 6.6): a link, the message of a provider or the file of a list opens
 * « Ajouter une source » filled in, once the page says it listens (phone-shared-list.ts). Nothing is added, nor
 * asked of a provider, before the user's own tap.
 */
final class SharedList extends PhonePart {
    /** Where the page reads the file, once: a list may weigh more than Android should hold for it. */
    private static final String PATH = "/aurora-shared-list";
    private static final int MAX_TEXT_LENGTH = 100_000;

    private String text;
    private String name;
    /** Taken by the page's own request, on another thread. */
    private volatile Uri file;
    private boolean heard;
    private boolean seen;

    SharedList(MainActivity app) {
        super(app);
    }

    @Override
    void onCreate(Bundle saved) {
        if (saved == null) onNewIntent(app.getIntent());
    }

    @Override
    void onNewIntent(Intent intent) {
        // Opened again from the recent apps, Android hands over the same intent: it was heard already.
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())
            || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        try {
            Uri sent = intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
            CharSequence said = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (sent != null) takeFile(sent);
            else if (said != null) hold(said.subSequence(0, Math.min(said.length(), MAX_TEXT_LENGTH)).toString(), null, null);
        } catch (RuntimeException e) { // another app wrote it, as it liked
            Log.w(ShellApp.TAG, "share not read (" + e.getClass().getSimpleName() + ")");
        }
    }

    /** Never a file of Aurora's own, which another app could ask it to read in its place. */
    private void takeFile(Uri sent) {
        if (!"content".equals(sent.getScheme()) || String.valueOf(sent.getAuthority()).contains(app.getPackageName())) return;
        // The app that keeps the file answers, and may take its time.
        new Thread(() -> {
            String called = nameOf(sent);
            app.runOnUiThread(() -> hold(null, called, sent));
        }, "shared-list").start();
    }

    private String nameOf(Uri sent) {
        try (Cursor found = app.getContentResolver().query(sent, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (found != null && found.moveToFirst() && found.getString(0) != null) return found.getString(0);
        } catch (RuntimeException e) { // not lent to Aurora, or gone: reading it will say so
            Log.w(ShellApp.TAG, "shared file without a name (" + e.getClass().getSimpleName() + ")");
        }
        return String.valueOf(sent.getLastPathSegment());
    }

    private void hold(String text, String name, Uri file) {
        this.text = text;
        this.name = name;
        this.file = file;
        tell();
    }

    /** A page asleep, or not read yet, hears nothing. */
    private void tell() {
        if (!heard || !seen || (text == null && name == null)) return;
        app.tell("sharedList", text, name);
        text = null;
        name = null;
    }

    /** For every request of the page, not on the screen's thread; null: not this one's. */
    WebResourceResponse answer(Uri asked) {
        Uri wanted = file;
        if (wanted == null || !PATH.equals(asked.getPath()) || !"127.0.0.1".equals(asked.getHost())) return null;
        file = null;
        try {
            return new WebResourceResponse("application/octet-stream", null, app.getContentResolver().openInputStream(wanted));
        } catch (IOException | RuntimeException e) {
            Log.w(ShellApp.TAG, "shared file not read (" + e.getClass().getSimpleName() + ")");
            return new WebResourceResponse("text/plain", null, 404, "Not Found", Collections.emptyMap(), null);
        }
    }

    @Override
    void onStart() {
        seen = true;
        tell();
    }

    @Override
    void onStop() {
        seen = false;
    }

    @Override
    void onPage(WebView page) {
        heard = false;
    }

    @Override
    void onRendererGone(boolean crashed, boolean visible) {
        heard = false;
    }

    @Override
    boolean onOrder(String order, List<?> args) {
        if (!order.equals("hearsSharedList")) return false;
        heard = true;
        tell();
        return true;
    }
}
