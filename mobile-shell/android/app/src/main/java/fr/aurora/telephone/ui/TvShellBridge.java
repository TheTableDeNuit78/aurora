package fr.aurora.telephone.ui;

import android.util.Log;

import fr.aurora.telephone.ShellApp;
import fr.aurora.telephone.backend.Json;

import java.util.List;

/**
 * Reads the page's orders ({@code AuroraPhone.tell(order, …)}, phone.js), on the UI thread. Only the
 * app's own page, in its main frame, gets here (MainActivity.makePage). The activity carries out the few
 * below; any other goes to the parts ({@link PhonePart#onOrder}), so a new order changes nothing here.
 */
final class TvShellBridge {
    /** Room for a copy of the page's settings, not for a page gone wrong. */
    private static final int MAX_LENGTH = 4 * 1024 * 1024;

    private final MainActivity activity;

    TvShellBridge(MainActivity activity) {
        this.activity = activity;
    }

    /** The order's name, then what goes with it; null: no order at all. */
    static List<?> read(String message) {
        if (message == null || message.length() > MAX_LENGTH) return null;
        Object parsed;
        try {
            parsed = Json.parse(message);
        } catch (Json.JsonException | NumberFormatException ignored) {
            return null;
        }
        if (!(parsed instanceof List<?>)) return null;
        List<?> said = (List<?>) parsed;
        return said.isEmpty() || !(said.get(0) instanceof String) ? null : said;
    }

    void receive(String message) {
        List<?> said = read(message);
        if (said == null) return;
        String order = (String) said.get(0);
        List<?> args = said.subList(1, said.size());
        Object first = args.isEmpty() ? null : args.get(0);
        switch (order) {
            case "onReady":
                Log.i(ShellApp.TAG, "web app ready");
                activity.onWebAppReady();
                break;
            case "quiet":
                if (first instanceof Number) activity.onQuiet(((Number) first).intValue());
                break;
            case "setKeepScreenOn":
                if (first instanceof Boolean) activity.onPlaying((Boolean) first);
                break;
            case "openExternal":
            case "onPlaybackError":
                if (args.size() < 2 || !(first instanceof String) || !(args.get(1) instanceof String)) return;
                // A page older than the app does not say where the film had stopped.
                double at = args.size() > 2 && args.get(2) instanceof Number ? ((Number) args.get(2)).doubleValue() : 0;
                // Nor what it wants back once the other player is closed (OtherPlayer).
                String film = args.size() > 3 && args.get(3) instanceof String ? (String) args.get(3) : null;
                if (order.equals("openExternal")) activity.openExternal((String) first, (String) args.get(1), at, film);
                else activity.offerExternal((String) first, (String) args.get(1), at, film);
                break;
            case "toast":
                if (first instanceof String) activity.toast((String) first);
                break;
            default:
                activity.onOrder(order, args);
        }
    }
}
