package fr.aurora.telephone.backend;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

/**
 * What the page asks of the films kept on the phone, one order at a time:
 * <pre>
 *   {"do": "list"}                                          {"films": [as the PC says its own]}
 *   {"do": "start", "film": what the page asks of the PC}   {"success": …, "id": …, "error": …}
 *   {"do": "pause" | "resume" | "retry" | "cancel" | "remove", "id": …}
 *   {"do": "move", "id": …, "position": "first" | "before" | "after", "target": …}
 *   {"do": "watches", "accounts": [those with no place left for a film]}
 * </pre>
 */
public final class FilmOrders {

    /** A film comes with its whole sheet: read again without a network. */
    public static final int MAX_BODY_BYTES = 256 * 1024;

    private final Supplier<FilmDownloads> films;

    /** @param films asked at the first order only: they are read from the storage. */
    public FilmOrders(Supplier<FilmDownloads> films) {
        this.films = films;
    }

    /** One order, one answer; never throws for what the page sent. */
    @SuppressWarnings("unchecked")
    public WebBackend.Response answer(String body) {
        Map<String, Object> asked;
        try {
            asked = (Map<String, Object>) Json.parse(body == null ? "" : body);
        } catch (Json.JsonException | ClassCastException e) {
            return refused();
        }
        String order = Json.optString(asked, "do");
        if (order == null) return refused();
        long id = number(asked, "id");
        switch (order) {
            case "list":
                Map<String, Object> said = Json.object();
                said.put("films", films.get().list());
                return WebBackend.json(200, said);
            case "start":
                if (!(asked.get("film") instanceof Map)) return refused();
                return WebBackend.json(200, films.get().start((Map<String, Object>) asked.get("film")));
            case "pause":
                return WebBackend.json(200, films.get().pause(id));
            case "resume":
                return WebBackend.json(200, films.get().resume(id));
            case "retry":
                return WebBackend.json(200, films.get().retry(id));
            case "cancel":
                return WebBackend.json(200, films.get().cancel(id));
            case "remove":
                return WebBackend.json(200, films.get().remove(id));
            case "move":
                String position = Json.optString(asked, "position");
                if (position == null || !position.matches("first|before|after")) return refused();
                return WebBackend.json(200, films.get().move(id, position, number(asked, "target")));
            case "watches":
                if (!(asked.get("accounts") instanceof List)) return refused();
                List<String> accounts = new ArrayList<>();
                for (Object account : (List<?>) asked.get("accounts")) accounts.add(String.valueOf(account));
                films.get().watches(accounts);
                Map<String, Object> done = Json.object();
                done.put("success", true);
                return WebBackend.json(200, done);
            default:
                return refused();
        }
    }

    /** 0, which is no film's: the answer says that it is not there. */
    private static long number(Map<String, Object> asked, String name) {
        Object value = asked.get(name);
        return value instanceof Number ? ((Number) value).longValue() : 0;
    }

    private static WebBackend.Response refused() {
        Map<String, Object> body = Json.object();
        body.put("message", "Not an order for the films");
        body.put("status", 400);
        return WebBackend.json(400, body);
    }
}
