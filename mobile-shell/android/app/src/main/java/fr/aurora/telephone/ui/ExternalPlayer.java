package fr.aurora.telephone.ui;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.util.Log;
import android.widget.Toast;

import fr.aurora.telephone.R;
import fr.aurora.telephone.ShellApp;
import fr.aurora.telephone.backend.DiagnosticRedactor;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.function.Consumer;

/** Hands a stream URL to an installed video player (VLC, Kodi, MX Player, ...). */
public final class ExternalPlayer {

    public static final class Candidate {
        public final String packageName;
        public final String label;

        Candidate(String packageName, String label) {
            this.packageName = packageName;
            this.label = label;
        }
    }

    /**
     * They begin where they are told: VLC, MX Player and Samsung's own. Google Photos reads no place at all (read in
     * its 7.27, 31 Dec 2026), nor may another: the film it is given begins there by itself ({@link FilmProvider}).
     */
    private static final List<String> READ_PLACES =
        Arrays.asList("org.videolan.vlc", "com.mxtech.videoplayer.ad", "com.mxtech.videoplayer.pro", "com.samsung.android.video");

    private static final String PHOTOS = "com.google.android.apps.photos";
    /** The first one seen to play, every time, an .mp4 that begins late: 7.67. */
    private static final int[] PHOTOS_PLAYS_LATE = {7, 67};

    private ExternalPlayer() {
    }

    /** Intent extras travel through a binder transaction with a hard size limit. */
    private static final int MAX_TITLE_LENGTH = 256;

    private static Intent viewIntent(String url, String title) {
        if (title != null && title.length() > MAX_TITLE_LENGTH) title = title.substring(0, MAX_TITLE_LENGTH);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(Uri.parse(url), "video/*");
        intent.putExtra(Intent.EXTRA_TITLE, title);
        intent.putExtra("title", title);
        return intent;
    }

    /** Installed apps able to play a network video stream. */
    public static List<Candidate> installedPlayers(Context context) {
        List<Candidate> out = new ArrayList<Candidate>();
        PackageManager pm = context.getPackageManager();
        Intent probe = viewIntent("http://example.com/stream.m3u8", "probe");
        List<ResolveInfo> infos = pm.queryIntentActivities(probe, 0);
        for (ResolveInfo info : infos) {
            if (info.activityInfo == null) continue;
            String pkg = info.activityInfo.packageName;
            if (pkg.equals(context.getPackageName())) continue;
            boolean seen = false;
            for (Candidate c : out) {
                if (c.packageName.equals(pkg)) {
                    seen = true;
                    break;
                }
            }
            if (seen) continue;
            CharSequence label = info.loadLabel(pm);
            out.add(new Candidate(pkg, label == null ? pkg : label.toString()));
        }
        return out;
    }

    /** Whichever player opens: the one chosen, the one Android opens by itself, or any that it will offer. */
    static boolean readsPlaces(Context context, String preferredPackage) {
        String known = known(context, preferredPackage);
        if (known != null) return READ_PLACES.contains(known);
        for (Candidate player : installedPlayers(context)) if (!READ_PLACES.contains(player.packageName)) return false;
        return true;
    }

    /**
     * An older Photos (its 7.8, 31 Dec 2026) turns round and round, now and then, before an .mp4 that begins late: from its
     * start, by its address, it plays. Chosen, or one of those Android will offer.
     */
    static boolean playsLateMp4(Context context, String preferredPackage) {
        String known = known(context, preferredPackage);
        if (known != null && !known.equals(PHOTOS)) return true;
        try {
            String[] version = context.getPackageManager().getPackageInfo(PHOTOS, 0).versionName.split("\\.");
            int major = Integer.parseInt(version[0]), minor = Integer.parseInt(version[1]);
            return major > PHOTOS_PLAYS_LATE[0] || major == PHOTOS_PLAYS_LATE[0] && minor >= PHOTOS_PLAYS_LATE[1];
        } catch (PackageManager.NameNotFoundException e) {
            return true;
        } catch (RuntimeException e) {
            // A version that says nothing: as an old one.
            return false;
        }
    }

    /** The player that will open, null when Android is to ask which. */
    private static String known(Context context, String preferredPackage) {
        if (preferredPackage != null && !preferredPackage.isEmpty()) return preferredPackage;
        ResolveInfo usual = context.getPackageManager().resolveActivity(viewIntent("http://example.com/film.mkv", "probe"), PackageManager.MATCH_DEFAULT_ONLY);
        if (usual != null && usual.activityInfo != null) {
            for (Candidate player : installedPlayers(context)) if (player.packageName.equals(usual.activityInfo.packageName)) return player.packageName;
        }
        return null;
    }

    /** Players of both kinds: Android asks which, and each one has the film in the way it reads. */
    private static Intent ask(Context context, Intent byAddress, Intent byItself) {
        List<Intent> told = new ArrayList<Intent>();
        for (Candidate player : installedPlayers(context)) {
            if (READ_PLACES.contains(player.packageName)) told.add(new Intent(byAddress).setPackage(player.packageName));
        }
        if (told.isEmpty()) return byItself;
        // One of them may be chosen, and ask the provider by itself: the account has one place.
        FilmProvider.rest();
        List<ComponentName> twice = new ArrayList<ComponentName>();
        for (ResolveInfo info : context.getPackageManager().queryIntentActivities(byItself, 0)) {
            if (READ_PLACES.contains(info.activityInfo.packageName)) twice.add(new ComponentName(info.activityInfo.packageName, info.activityInfo.name));
        }
        return Intent.createChooser(byItself, context.getString(R.string.open_with))
            .putExtra(Intent.EXTRA_INITIAL_INTENTS, told.toArray(new Intent[0]))
            .putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, twice.toArray(new ComponentName[0]))
            .addFlags(Intent.FLAG_ACTIVITY_NO_USER_ACTION);
    }

    /**
     * @param film the film that begins there by itself, for a player that reads no place; null: by its address.
     * @param startSeconds where the film goes on; 0: the other player starts it as it wants, from its
     *     own memory of it too.
     * @param launch how it leaves: an answer awaited ({@link OtherPlayerActivity}) or not ({@link OtherPlayer}).
     * @return what the player was given; null when none was launched.
     */
    static String open(Context context, String url, Uri film, String title, double startSeconds, String preferredPackage, Consumer<Intent> launch) {
        Intent intent = viewIntent(url, title == null ? "" : title);
        // VLC and MX Player read the same one, in milliseconds, an int and not a long: MX Player takes
        // nothing else, and VLC looks for an int after a long (VideoPlayerActivity.loadMedia).
        int startMs = (int) (startSeconds * 1000);
        if (startMs > 0) {
            intent.putExtra("position", startMs);
            // Samsung's own player reads this one alone, and as a long (read in its 7.3.50, seen on a Galaxy A55).
            intent.putExtra("resume_position", (long) startMs);
        }
        // He does not leave the app for another: no small window of ours over that player (SmallWindow).
        intent.addFlags(Intent.FLAG_ACTIVITY_NO_USER_ACTION);
        if (film != null) {
            Intent byItself = new Intent(intent).setDataAndType(film, "video/*").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            String known = known(context, preferredPackage);
            if (launched(known == null ? ask(context, intent, byItself) : byItself.setPackage(known), launch)) return film.toString();
            // A player of web addresses alone.
        }
        boolean preferred = preferredPackage != null && !preferredPackage.isEmpty();
        // The preferred app may be gone, or refuse: Android then asks which.
        if (preferred && launched(new Intent(intent).setPackage(preferredPackage), launch) || launched(intent, launch)) return url;
        Toast.makeText(context, R.string.no_external_player, Toast.LENGTH_LONG).show();
        return null;
    }

    private static boolean launched(Intent intent, Consumer<Intent> launch) {
        try {
            launch.accept(intent);
            return true;
        } catch (RuntimeException e) {
            // ActivityNotFoundException, but also SecurityException (the player's activity is no
            // longer exported) or a too-large transaction: none of them may take the shell down.
            Log.w(ShellApp.TAG, "external player launch failed: " + DiagnosticRedactor.redact(e.toString()));
            return false;
        }
    }
}
