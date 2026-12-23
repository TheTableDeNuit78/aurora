package fr.aurora.telephone.ui;

import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Log;
import android.webkit.WebView;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;

import fr.aurora.telephone.R;
import fr.aurora.telephone.ShellApp;

import java.io.IOException;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * A file the page gives, written where the user says (APK-MOBILE.md, 4.36): the backup of the accounts. A
 * page in an app has no download, a link to one goes nowhere without a word. Android's own « Save » window
 * asks where, and gives the right to write there, there only.
 *
 * The page (phone-save-file.ts) sends the text in pieces, « filePart », each answered by « fileHeard »; then
 * its name, « saveFile ». « fileAsked » says if the window is there; « fileSaved », how it ended: true, false,
 * or null when the user closed it.
 */
final class SaveFile extends PhonePart {
    private static final String JSON = "application/json";

    private ActivityResultLauncher<String> window;
    private List<String> pieces = new ArrayList<>();
    /** What the open window is for. Null once Android closed the app under it: the page's text went with it. */
    private List<String> asked;

    SaveFile(MainActivity app) {
        super(app);
    }

    /** Before the app shows, or Android could not give back the answer of a window it closed the app under. */
    @Override
    void onCreate(Bundle saved) {
        window = app.registerForActivityResult(new ActivityResultContracts.CreateDocument(JSON), this::chosen);
    }

    @Override
    void onPage(WebView page) {
        pieces = new ArrayList<>();
    }

    @Override
    boolean onOrder(String order, List<?> args) {
        Object first = args.isEmpty() ? null : args.get(0);
        switch (order) {
            case "filePart":
                if (!(first instanceof String)) return true;
                // The first piece of a file: what an earlier try left is dropped.
                if (args.size() > 1 && Boolean.TRUE.equals(args.get(1))) pieces = new ArrayList<>();
                pieces.add((String) first);
                app.tell("fileHeard");
                return true;
            case "saveFile":
                if (first instanceof String) app.tell("fileAsked", ask((String) first));
                return true;
            default:
                return false;
        }
    }

    private boolean ask(String name) {
        try {
            window.launch(name);
        } catch (ActivityNotFoundException e) {
            Log.w(ShellApp.TAG, "no window to save a file", e);
            return false;
        }
        asked = pieces;
        pieces = new ArrayList<>();
        return true;
    }

    private void chosen(Uri where) {
        List<String> text = asked;
        asked = null;
        if (where == null) {
            app.tell("fileSaved", (Object) null);
            return;
        }
        ContentResolver files = app.getContentResolver();
        Reopen.DISK.execute(() -> {
            boolean saved = write(files, where, text);
            app.runOnUiThread(() -> {
                // The page that asked is gone: nobody else would say it.
                if (text == null) app.toast(app.getString(R.string.file_not_saved));
                app.tell("fileSaved", saved);
            });
        });
    }

    private static boolean write(ContentResolver files, Uri where, List<String> text) {
        // As in WebFileChooser: the window is untrusted, a « file:// » address could be one of our own files.
        if (!ContentResolver.SCHEME_CONTENT.equals(where.getScheme())) return false;
        boolean begun = false;
        if (text != null) {
            // « wt »: of an older file replaced by this one, nothing stays behind.
            try (OutputStream file = files.openOutputStream(where, "wt")) {
                begun = file != null;
                Writer writer = new OutputStreamWriter(file, StandardCharsets.UTF_8);
                for (String piece : text) writer.write(piece);
                writer.flush();
                return true;
            } catch (IOException | RuntimeException e) { // Closing it can still say there is no room left.
                Log.w(ShellApp.TAG, "the file cannot be written", e);
            }
        }
        // Empty or cut short, it would pass for a backup. One chosen to be replaced and still whole stays.
        if (begun || isEmpty(files, where)) remove(files, where);
        return false;
    }

    private static boolean isEmpty(ContentResolver files, Uri where) {
        try (Cursor said = files.query(where, new String[] {OpenableColumns.SIZE}, null, null, null)) {
            return said != null && said.moveToFirst() && !said.isNull(0) && said.getLong(0) == 0;
        } catch (RuntimeException e) {
            return false;
        }
    }

    private static void remove(ContentResolver files, Uri where) {
        try {
            DocumentsContract.deleteDocument(files, where);
        } catch (IOException | RuntimeException e) {
            Log.w(ShellApp.TAG, "the empty file stays", e);
        }
    }
}
