package fr.aurora.telephone;

import android.content.Context;
import android.content.SharedPreferences;

/** The shell's few settings. */
public class Prefs {

    public static final String NAME = "tvshell";
    public static final String KEY_PROMPT_ON_ERROR = "promptExternalOnError";
    public static final String KEY_EXTERNAL_PLAYER = "externalPlayerPackage";
    public static final String KEY_SERVER_PORT = "serverPort";
    public static final String KEY_DEBUG = "webDebug";
    public static final String KEY_SMALL_WINDOW = "smallWindowAuto";
    public static final String KEY_NEXT_APP_OFFER = "nextAppOffer";
    public static final String KEY_WIFI_ONLY = "wifiOnly";
    public static final String KEY_WIFI_LOST_AT = "wifiLostAt";
    public static final String KEY_NIGHT = "night";

    private final SharedPreferences prefs;

    public Prefs(Context context) {
        prefs = context.getApplicationContext().getSharedPreferences(NAME, Context.MODE_PRIVATE);
    }

    /** Offer the external player when the browser player cannot play a stream. */
    public boolean promptExternalOnError() {
        return prefs.getBoolean(KEY_PROMPT_ON_ERROR, true);
    }

    public void setPromptExternalOnError(boolean value) {
        prefs.edit().putBoolean(KEY_PROMPT_ON_ERROR, value).apply();
    }

    /** Package name of the preferred external player, or null for the system chooser. */
    public String externalPlayerPackage() {
        String value = prefs.getString(KEY_EXTERNAL_PLAYER, null);
        return value == null || value.isEmpty() ? null : value;
    }

    public void setExternalPlayerPackage(String packageName) {
        prefs.edit().putString(KEY_EXTERNAL_PLAYER, packageName == null ? "" : packageName).apply();
    }

    public int serverPort() {
        return prefs.getInt(KEY_SERVER_PORT, 43330);
    }

    /** False until the first server start persisted the port the web app's storage belongs to. */
    public boolean hasServerPort() {
        return prefs.contains(KEY_SERVER_PORT);
    }

    public void setServerPort(int port) {
        prefs.edit().putInt(KEY_SERVER_PORT, port).apply();
    }

    /** Leaving Aurora while a video plays keeps it in a small window. */
    public boolean smallWindowAuto() {
        return prefs.getBoolean(KEY_SMALL_WINDOW, true);
    }

    public void setSmallWindowAuto(boolean value) {
        prefs.edit().putBoolean(KEY_SMALL_WINDOW, value).apply();
    }

    /**
     * What is heavy and can wait does, on a network paid by the gigabyte (PhoneNetwork.heavyWaits). Off until he
     * asks (C729, Hugo, 28 Dec 2026 at 15:11: « EN 4g ou 5[G] FAIRE comme le wifi »).
     */
    public boolean wifiOnly() {
        return prefs.getBoolean(KEY_WIFI_ONLY, false);
    }

    public void setWifiOnly(boolean value) {
        prefs.edit().putBoolean(KEY_WIFI_ONLY, value).apply();
    }

    /** When the Wi-Fi last left while Aurora was on the screen (the clock of the phone, in ms); 0: never. */
    public long wifiLostAt() {
        return prefs.getLong(KEY_WIFI_LOST_AT, 0);
    }

    public void setWifiLostAt(long when) {
        prefs.edit().putLong(KEY_WIFI_LOST_AT, when).apply();
    }

    /** When a newer app may be offered again (the clock of the phone, in ms); 0: at once. */
    public long nextAppOffer() {
        return prefs.getLong(KEY_NEXT_APP_OFFER, 0);
    }

    public void setNextAppOffer(long when) {
        prefs.edit().putLong(KEY_NEXT_APP_OFFER, when).apply();
    }

    /** What the last night brought, or why it ended, for the diagnostics; null: none yet. */
    public String night() {
        return prefs.getString(KEY_NIGHT, null);
    }

    public void setNight(String said) {
        prefs.edit().putString(KEY_NIGHT, said).apply();
    }

    /** « Effacer les données »: as on the first day, but for the port, which is no setting. */
    public void reset() {
        prefs.edit().remove(KEY_PROMPT_ON_ERROR).remove(KEY_EXTERNAL_PLAYER).remove(KEY_SMALL_WINDOW)
            .remove(KEY_WIFI_ONLY).remove(KEY_WIFI_LOST_AT).remove(KEY_DEBUG).remove(KEY_NIGHT).apply();
    }

    /** Remote debugging of the WebView (chrome://inspect over ADB). */
    public boolean webDebug() {
        return prefs.getBoolean(KEY_DEBUG, false);
    }

    public void setWebDebug(boolean value) {
        prefs.edit().putBoolean(KEY_DEBUG, value).apply();
    }
}
