package fr.aurora.telephone.ui;

import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.webkit.WebView;

import fr.aurora.telephone.Films;
import fr.aurora.telephone.ShellApp;

import java.util.List;

/**
 * A film handed to another player, and where it stopped there, for Aurora to go on from it (Hugo, 29 Dec 2026
 * at 19:31): {@link OtherPlayerActivity} hears that player and keeps its answer, told here to the page once it
 * says it listens (phone-other-player-return.ts). Android may have closed Aurora meanwhile, and the page is
 * then read again.
 */
final class OtherPlayer extends PhonePart {
    /** It goes through Android's own hands, which take no more than a megabyte of an app at once. */
    private static final int MAX_FILM_LENGTH = 100_000;

    /** Android holds it weakly: it lives as long as this. */
    private final SharedPreferences.OnSharedPreferenceChangeListener closed = (answer, key) -> tell();
    private final FilmPlayer films;
    private SharedPreferences kept;
    private boolean heard;
    private boolean seen;

    OtherPlayer(MainActivity app, FilmPlayer films) {
        super(app);
        this.films = films;
    }

    @Override
    void onCreate(Bundle saved) {
        kept = OtherPlayerActivity.kept(app);
        kept.registerOnSharedPreferenceChangeListener(closed);
    }

    @Override
    void onDestroy() {
        kept.unregisterOnSharedPreferenceChangeListener(closed);
    }

    @Override
    void onStart() {
        seen = true;
        // Left open under Aurora, that player would keep the account's place.
        FilmProvider.rest();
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
        if (!order.equals("hearsOtherPlayer")) return false;
        heard = true;
        tell();
        return true;
    }

    /** @param film what the page wants back with where it stopped; null: nothing is awaited. */
    void open(String url, String title, double startSeconds, String preferredPackage, String film) {
        Films downloads = ((ShellApp) app.getApplication()).films();
        if (film != null && film.length() <= MAX_FILM_LENGTH) {
            boolean byItself = startSeconds > 0 && !ExternalPlayer.readsPlaces(app, preferredPackage);
            // First of all: its place given back, a download would take it.
            downloads.lend();
            // It is made while Aurora still shows: the account has one place.
            if (byItself) films.letGo();
            OtherPlayerActivity.open(app, url, title, startSeconds, preferredPackage, film, byItself);
        } else if (ExternalPlayer.open(app, url, null, title, startSeconds, preferredPackage,
            intent -> app.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))) != null) {
            downloads.lend();
        }
    }

    /** The answer comes before or after Aurora shows again; a page asleep hears nothing. */
    private void tell() {
        String film = kept.getString(OtherPlayerActivity.FILM, null);
        if (film == null || !heard || !seen) return;
        app.tell("otherPlayerClosed", film, kept.getLong(OtherPlayerActivity.SECONDS, 0), kept.getLong(OtherPlayerActivity.LENGTH, 0),
            kept.getLong(OtherPlayerActivity.SINCE, 0), kept.getLong(OtherPlayerActivity.AT, 0));
        kept.edit().clear().apply();
    }
}
