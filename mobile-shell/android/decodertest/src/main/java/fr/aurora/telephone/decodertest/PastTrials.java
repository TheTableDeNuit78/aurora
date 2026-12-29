package fr.aurora.telephone.decodertest;

import android.content.Context;
import android.util.AtomicFile;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * What the films of before gave, kept on the phone: Android may stop the app as soon as its screen is left, and the
 * icon's shortcut opens a screen without a film. Titles and decoders, never an address.
 */
final class PastTrials {

    private static final int MOST = 30;
    /** All of them go through the clipboard, which stops the app past a million bytes, two a character. */
    private static final int MOST_CHARACTERS = 100_000;
    private static final String START = "start";
    private static final String TOLD = "told";

    private final AtomicFile file;
    private JSONArray trials;

    PastTrials(Context context) {
        file = new AtomicFile(new File(context.getCacheDir(), "decodertest-trials.json"));
        try {
            trials = new JSONArray(new String(file.readFully(), StandardCharsets.UTF_8));
        } catch (IOException | JSONException e) {
            trials = new JSONArray(); // none yet, or Android took the cache back
        }
    }

    /** Known by its start: left again, a trial takes the place of what it said before. */
    void keep(long start, String told) {
        List<JSONObject> kept = new ArrayList<>();
        for (JSONObject one : all()) if (one.optLong(START) != start) kept.add(one);
        try {
            kept.add(new JSONObject().put(START, start).put(TOLD, told));
        } catch (JSONException e) {
            return; // a number that is none: nothing here is
        }
        int from = kept.size();
        for (int characters = 0; from > 0 && kept.size() - from < MOST; from--) {
            characters += kept.get(from - 1).optString(TOLD).length();
            if (characters > MOST_CHARACTERS) break;
        }
        trials = new JSONArray(kept.subList(from, kept.size()));
        write();
    }

    /** The oldest first, without the one of that start: the screen says it itself. */
    List<String> without(long start) {
        List<String> out = new ArrayList<>();
        for (JSONObject one : all()) if (one.optLong(START) != start) out.add(one.optString(TOLD));
        return out;
    }

    private List<JSONObject> all() {
        List<JSONObject> out = new ArrayList<>();
        for (int i = 0; i < trials.length(); i++) if (trials.optJSONObject(i) != null) out.add(trials.optJSONObject(i));
        return out;
    }

    private void write() {
        FileOutputStream out = null;
        try {
            out = file.startWrite();
            out.write(trials.toString().getBytes(StandardCharsets.UTF_8));
            file.finishWrite(out);
        } catch (IOException e) {
            if (out != null) file.failWrite(out);
            Log.w(DecoderTestActivity.TAG, "The trials of before are not written", e);
        }
    }
}
