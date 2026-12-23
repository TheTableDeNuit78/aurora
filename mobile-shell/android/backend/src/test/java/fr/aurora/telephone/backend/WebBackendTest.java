package fr.aurora.telephone.backend;

import static fr.aurora.telephone.backend.TestMain.assertEquals;
import static fr.aurora.telephone.backend.TestMain.assertTrue;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Route contract checks with a scripted fetcher (no network). */
public class WebBackendTest {

    /** Records requests and answers from a table. */
    static final class FakeFetcher extends HttpFetcher {
        final List<String> urls = new ArrayList<String>();
        final List<Map<String, String>> headers = new ArrayList<Map<String, String>>();
        final Map<String, String> answers = new LinkedHashMap<String, String>();
        ProviderException failure;
        int catalogues;
        Caller caller;
        boolean letsIn;
        String network = "wifi";

        @Override
        public String network() {
            return network;
        }

        @Override
        public Result get(String url, Map<String, String> requestHeaders, int timeoutMs, Runnable onConnect) throws ProviderException {
            urls.add(url);
            headers.add(requestHeaders == null ? new LinkedHashMap<String, String>() : requestHeaders);
            if (letsIn) onConnect.run();
            if (failure != null) throw failure;
            for (Map.Entry<String, String> entry : answers.entrySet()) {
                if (url.startsWith(entry.getKey())) return new Result(200, entry.getValue(), "application/json");
            }
            throw new ProviderException(404, "Not Found");
        }

        @Override
        public Result getJson(String url, Map<String, String> requestHeaders, int timeoutMs, Runnable onConnect, Caller waiting) throws ProviderException {
            catalogues++;
            caller = waiting;
            Result text = get(url, requestHeaders, timeoutMs, onConnect);
            try {
                byte[] bytes = text.body.getBytes(StandardCharsets.UTF_8);
                return readJson(text.status, new ByteArrayInputStream(bytes), bytes.length, text.contentType, MAX_JSON_BYTES, waiting);
            } catch (IOException e) {
                throw mapNetworkError(e);
            }
        }
    }

    static Map<String, List<String>> query(String... keyValues) {
        Map<String, List<String>> q = new LinkedHashMap<String, List<String>>();
        for (int i = 0; i + 1 < keyValues.length; i += 2) q.put(keyValues[i], Collections.singletonList(keyValues[i + 1]));
        return q;
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> body(WebBackend.Response r) {
        return (Map<String, Object>) Json.parse(r.bodyText());
    }

    public void testPayloadIsValidatedNotRebuilt() {
        assertTrue("valid json is raw", WebBackend.payloadOf(" { \"a\" : [ 1 , 2 ] } ") instanceof Json.Raw);
        assertEquals("trimmed, otherwise verbatim", "{ \"a\" : [ 1 , 2 ] }", WebBackend.payloadOf(" { \"a\" : [ 1 , 2 ] } ").toString());
        assertEquals("almost json stays text", "{\"a\":1,}", WebBackend.payloadOf("{\"a\":1,}"));
        assertEquals("text stays text", "Not JSON", WebBackend.payloadOf("Not JSON"));
        assertEquals("null body", "", WebBackend.payloadOf(null));
        assertEquals("scalar", "42", WebBackend.payloadOf("42").toString());
        Map<String, Object> out = Json.object();
        out.put("payload", WebBackend.payloadOf("[1, 2]"));
        assertEquals("written as given", "{\"payload\":[1, 2]}", WebBackend.json(200, out).bodyText());

        // A hand-made panel answer with a raw tab and line feed in a plot: rebuilt and re-escaped,
        // never passed through (the browser's JSON.parse would reject the whole envelope).
        Object lenient = WebBackend.payloadOf("[{\"plot\":\"a\nb\tc\"}]");
        assertTrue("lenient json is rebuilt", !(lenient instanceof Json.Raw));
        out.put("payload", lenient);
        String text = WebBackend.json(200, out).bodyText();
        for (int i = 0; i < text.length(); i++) assertTrue("no raw control character in " + text, text.charAt(i) >= 0x20);
        assertTrue("plot kept", text.contains("\"plot\":\"a\\nb\\tc\""));
    }

    public void testBomPrefixedProviderJsonStaysStructured() {
        String[] payloads = { "{\"user_info\":{\"auth\":1}}", "[{\"synthetic_id\":1}]", "\"synthetic-value\"", "null", "true", "42" };
        for (String json : payloads) {
            Object payload = WebBackend.payloadOf("\uFEFF" + json);
            assertTrue("BOM JSON must not become a string", payload instanceof Json.Raw);
            assertEquals("BOM removed before writing JSON", json, payload.toString());
        }
        String embedded = "{\"synthetic\":\"left\uFEFFright\"}";
        assertEquals("BOM inside JSON text is preserved", embedded, WebBackend.payloadOf("\uFEFF" + embedded).toString());
    }

    static String register(WebBackend backend, String url) {
        WebBackend.Response r = backend.handle("POST", "/provider-targets", null, "{\"url\":" + Json.write(url) + "}");
        assertEquals("register status", 200, Integer.valueOf(r.status));
        return (String) body(r).get("targetId");
    }

    public void testHealthAndConfig() {
        WebBackend backend = new WebBackend(new FakeFetcher(), "/api");
        WebBackend.Response health = backend.handle("GET", "/health", null, null);
        assertEquals("health", "ok", body(health).get("status"));
        WebBackend.Response config = backend.handle("GET", "/config.js", null, null);
        assertTrue("config js", config.bodyText().contains("\"BACKEND_URL\":\"/api\""));
        assertEquals("404", 404, Integer.valueOf(backend.handle("GET", "/nope", null, null).status));
        // The PWA probes /v1/instance at start-up; a 404 means "a backend without
        // server storage", so it keeps its data in the WebView (IndexedDB).
        assertEquals("no server storage", 404, Integer.valueOf(backend.handle("GET", "/v1/instance", null, null).status));
        assertEquals("no storage routes", 404, Integer.valueOf(backend.handle("GET", "/v1/playlists", null, null).status));
        assertEquals("parse-xml unsupported", 501, Integer.valueOf(backend.handle("GET", "/parse-xml", query("targetId", "x"), null).status));
    }

    /** The page is served from the same address: a browser that asks for another site is told nothing. */
    public void testNoOtherSiteIsLetIn() {
        WebBackend backend = new WebBackend(new FakeFetcher(), "/api");
        for (String method : new String[] {"OPTIONS", "GET", "POST"}) {
            for (String path : new String[] {"/health", "/config.js", "/provider-targets", "/xtream"}) {
                WebBackend.Response r = backend.handle(method, path, null, null);
                assertEquals(method + " " + path, "[Cache-Control]", r.headers.keySet().toString());
                if ("OPTIONS".equals(method)) assertEquals("no permission asked " + path, 404, Integer.valueOf(r.status));
            }
        }
    }

    public void testProviderTargetsValidation() {
        WebBackend backend = new WebBackend(new FakeFetcher(), "/api");
        assertEquals("missing url", 400, Integer.valueOf(backend.handle("POST", "/provider-targets", null, "{}").status));
        assertEquals("bad json", 400, Integer.valueOf(backend.handle("POST", "/provider-targets", null, "{bad").status));
        assertEquals("ftp", 400, Integer.valueOf(backend.handle("POST", "/provider-targets", null, "{\"url\":\"ftp://x/y\"}").status));
        assertEquals("garbage", 400, Integer.valueOf(backend.handle("POST", "/provider-targets", null, "{\"url\":\"not a url\"}").status));
        String id1 = register(backend, "http://Provider.example:8080/get.php?username=u&password=p");
        String id2 = register(backend, "http://Provider.example:8080/get.php?username=u&password=p");
        assertEquals("stable id", id1, id2);
        assertEquals("sha256 hex", 64, Integer.valueOf(id1.length()));
        assertEquals("missing targetId", 400, Integer.valueOf(backend.handle("GET", "/parse", query(), null).status));
        assertEquals("unknown targetId", 404, Integer.valueOf(backend.handle("GET", "/parse", query("targetId", "zzz"), null).status));
        assertEquals("reset without url", 400, Integer.valueOf(backend.handle("POST", "/connectivity-guard/reset", null, "{}").status));
        assertEquals("reset of garbage", Boolean.FALSE, reset(backend, "not a url"));
    }

    private static Object reset(WebBackend backend, String url) {
        return body(backend.handle("POST", "/connectivity-guard/reset", null, "{\"url\":" + Json.write(url) + "}")).get("reset");
    }

    /** Asks four times; how many reached the provider. */
    private static int askedOfFour(WebBackend backend, FakeFetcher fetcher, String path, String... keyValues) {
        int before = fetcher.urls.size();
        for (int i = 0; i < 4; i++) {
            assertEquals("answered with 200", 200, Integer.valueOf(backend.handle("GET", path, query(keyValues), null).status));
        }
        return fetcher.urls.size() - before;
    }

    public void testASilentProviderIsNoLongerAsked() {
        FakeFetcher fetcher = new FakeFetcher();
        WebBackend backend = new WebBackend(fetcher, "/api");
        String id = register(backend, "http://Dead.example:80/panel/get.php?username=u");
        String[] catalog = {"targetId", id, "username", "u", "action", "get_series"};
        for (String code : new String[] {"ENOTFOUND", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ETIMEDOUT"}) {
            fetcher.failure = new ProviderException("synthetic", code);
            assertEquals(code, 2, Integer.valueOf(askedOfFour(backend, fetcher, "/xtream", catalog)));
            assertEquals("asked for a real try", Boolean.TRUE, reset(backend, "http://dead.example/my list.m3u"));
        }

        askedOfFour(backend, fetcher, "/xtream", catalog);
        for (String test : new String[] {"false", "true"}) {
            Map<String, Object> refused = body(backend.handle("GET", "/xtream", query("targetId", id, "connectionTest", test), null));
            assertEquals("the words the page knows",
                "{message=Portal http://dead.example is not responding; skipped after repeated connection failures, status=502}", refused.toString());
        }
        int before = fetcher.urls.size();
        backend.handle("GET", "/parse", query("targetId", id), null);
        assertEquals("a list is always asked", before + 1, Integer.valueOf(fetcher.urls.size()));

        fetcher.network = "4g";
        assertEquals("over another network", 2, Integer.valueOf(askedOfFour(backend, fetcher, "/xtream", catalog)));
    }

    public void testAProviderThatIsThereIsAlwaysAsked() {
        ProviderException elsewhere = new ProviderException("a dead address it sent us to", "ECONNREFUSED");
        elsewhere.initialResponded = true;
        ProviderException slow = new ProviderException("let in, never answered", "ETIMEDOUT");
        for (ProviderException failure : new ProviderException[] {elsewhere, slow, new ProviderException(502, "Bad Gateway"),
            new ProviderException("cut", "ECONNRESET"), new ProviderException("certificate", "UNABLE_TO_VERIFY_LEAF_SIGNATURE")}) {
            FakeFetcher fetcher = new FakeFetcher();
            WebBackend backend = new WebBackend(fetcher, "/api");
            String id = register(backend, "http://there.example");
            fetcher.failure = failure;
            fetcher.letsIn = failure == slow;
            assertEquals(failure.getMessage(), 4, Integer.valueOf(askedOfFour(backend, fetcher, "/xtream", "targetId", id)));
        }
    }

    public void testLookingForAPortalIsNeverHeldBack() {
        FakeFetcher fetcher = new FakeFetcher();
        WebBackend backend = new WebBackend(fetcher, "/api");
        String id = register(backend, "http://portal.example/c/");
        String[] looking = {"targetId", id, "action", "handshake", "skipConnectionGuard", "true"};
        String[] ordinary = {"targetId", id, "action", "get_genres"};
        fetcher.failure = new ProviderException("synthetic", "ECONNREFUSED");
        assertEquals("looking", 4, Integer.valueOf(askedOfFour(backend, fetcher, "/stalker", looking)));
        assertEquals("nothing was counted", 2, Integer.valueOf(askedOfFour(backend, fetcher, "/stalker", ordinary)));
        assertEquals("still looking", 4, Integer.valueOf(askedOfFour(backend, fetcher, "/stalker", looking)));
        fetcher.failure = new ProviderException(404, "Not Found");
        assertEquals("not there, but there is someone", 4, Integer.valueOf(askedOfFour(backend, fetcher, "/stalker", looking)));
        assertEquals("asked again", 4, Integer.valueOf(askedOfFour(backend, fetcher, "/stalker", ordinary)));
    }

    /** The one request sent to see must always give its place back, whatever stops it. */
    public void testALookThatProvesNothingLetsTheNextOneLook() {
        long[] at = {1_000_000};
        FakeFetcher fetcher = new FakeFetcher();
        WebBackend backend = new WebBackend(fetcher, "/api", new HostGuard() {
            @Override
            long now() {
                return at[0];
            }
        });
        String id = register(backend, "http://dead.example");
        fetcher.failure = new ProviderException("synthetic", "ETIMEDOUT");
        askedOfFour(backend, fetcher, "/xtream", "targetId", id);
        at[0] += 30_000;
        fetcher.failure = new ProviderException("synthetic", "ECONNRESET");
        assertEquals("each looks in turn", 4, Integer.valueOf(askedOfFour(backend, fetcher, "/xtream", "targetId", id)));
    }

    public void testPlaylistUrlWithSpacesIsNormalizedWithoutReencoding() {
        FakeFetcher fetcher = new FakeFetcher();
        WebBackend backend = new WebBackend(fetcher, "/api");
        String normalized = "https://provider.example/Synthetic%20List.m3u?label=two%20words&token=synthetic%2Fvalue";
        fetcher.answers.put(normalized, "#EXTM3U\n#EXTINF:-1,Synthetic Channel\nhttps://media.example/channel.ts\n");
        String id = register(backend, "https://provider.example/Synthetic List.m3u?label=two words&token=synthetic%2Fvalue");
        assertEquals("same target for encoded spelling", register(backend, normalized), id);
        WebBackend.Response response = backend.handle("GET", "/parse", query("targetId", id), null);
        assertEquals("normalized playlist is fetched", normalized, fetcher.urls.get(0));
        assertEquals("playlist import", 200, response.status);
        assertEquals("playlist count", 1, ((Number) body(response).get("count")).intValue());
    }

    @SuppressWarnings("unchecked")
    public void testParseBuildsThePlaylistRecord() {
        FakeFetcher fetcher = new FakeFetcher();
        fetcher.answers.put("http://prov.example/lists/tv.m3u",
            "#EXTM3U\n#KODIPROP:inputstream.adaptive.license_type=clearkey\n#KODIPROP:inputstream.adaptive.license_key=00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100\n#EXTINF:-1 tvg-id=\"a\" group-title=\"G\",A\nhttp://s/a.mpd\n#EXTINF:-1,B\nhttp://s/b.ts|User-Agent=X\n");
        WebBackend backend = new WebBackend(fetcher, "/api");
        String id = register(backend, "http://prov.example/lists/tv.m3u");
        WebBackend.Response r = backend.handle("GET", "/parse", query("targetId", id, "userAgent", " MyUA "), null);
        assertEquals("status", 200, Integer.valueOf(r.status));
        assertEquals("user agent forwarded", "MyUA", fetcher.headers.get(0).get("User-Agent"));
        Map<String, Object> playlist = body(r);
        assertEquals("title from last segment", "tv.m3u", playlist.get("title"));
        assertEquals("filename", "tv.m3u", playlist.get("filename"));
        assertEquals("count", 2, Integer.valueOf(((Number) playlist.get("count")).intValue()));
        assertEquals("url", "http://prov.example/lists/tv.m3u", playlist.get("url"));
        assertEquals("userAgent", "MyUA", playlist.get("userAgent"));
        assertEquals("id == _id", playlist.get("id"), playlist.get("_id"));
        assertTrue("importDate iso", ((String) playlist.get("importDate")).matches("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z"));
        assertEquals("favorites", 0, Integer.valueOf(((List<Object>) playlist.get("favorites")).size()));
        assertEquals("autoRefresh", Boolean.FALSE, playlist.get("autoRefresh"));
        Map<String, Object> inner = (Map<String, Object>) playlist.get("playlist");
        List<Object> items = (List<Object>) inner.get("items");
        Map<String, Object> first = (Map<String, Object>) items.get(0);
        assertTrue("item id", first.get("id") instanceof String && ((String) first.get("id")).length() >= 8);
        assertEquals("item name", "A", first.get("name"));
        assertEquals("item url", "http://s/a.mpd", first.get("url"));
        Map<String, Object> drm = (Map<String, Object>) first.get("drm");
        assertEquals("drm supported", Boolean.TRUE, drm.get("supported"));
        Map<String, Object> second = (Map<String, Object>) items.get(1);
        assertTrue("no drm on plain item", !second.containsKey("drm"));
        assertEquals("pipe ua", "X", ((Map<String, Object>) second.get("http")).get("user-agent"));
        assertEquals("pipe stripped", "http://s/b.ts", second.get("url"));
    }

    public void testParseErrors() {
        FakeFetcher fetcher = new FakeFetcher();
        WebBackend backend = new WebBackend(fetcher, "/api");
        String id = register(backend, "http://prov.example/missing.m3u");
        WebBackend.Response notFound = backend.handle("GET", "/parse", query("targetId", id), null);
        assertEquals("404 passthrough", 404, Integer.valueOf(notFound.status));
        assertEquals("404 message", "Not Found", body(notFound).get("message"));

        fetcher.failure = new ProviderException("getaddrinfo", "ENOTFOUND");
        WebBackend.Response dns = backend.handle("GET", "/parse", query("targetId", id), null);
        assertEquals("dns status", 500, Integer.valueOf(dns.status));
        assertEquals("dns message", "Error, something went wrong (ENOTFOUND)", body(dns).get("message"));
        assertEquals("dns code", "ENOTFOUND", body(dns).get("code"));

        fetcher.failure = null;
        fetcher.answers.put("http://prov.example/missing.m3u", "<html>not a playlist</html>");
        WebBackend.Response invalid = backend.handle("GET", "/parse", query("targetId", id), null);
        assertEquals("invalid playlist", 500, Integer.valueOf(invalid.status));
        assertEquals("invalid message", "Error, something went wrong", body(invalid).get("message"));
    }

    @SuppressWarnings("unchecked")
    public void testXtreamProxy() {
        FakeFetcher fetcher = new FakeFetcher();
        fetcher.answers.put("http://xc.example:8080/player_api.php?username=u%20u&password=p%26p&action=get_live_streams&category_id=7",
            "[{\"stream_id\":1,\"name\":\"One\",\"num\":1.0}]");
        fetcher.answers.put("http://xc.example:8080/player_api.php?username=u%20u&password=p%26p",
            "{\"user_info\":{\"auth\":1}}");
        fetcher.answers.put("http://xc.example:8080/player_api.php?username=x&password=y", "Not JSON at all");
        WebBackend backend = new WebBackend(fetcher, "/api");
        String id = register(backend, "http://xc.example:8080/get.php?username=u&password=p");

        WebBackend.Response r = backend.handle("GET", "/xtream", query("targetId", id, "username", "u u", "password", "p&p", "action", "get_live_streams", "category_id", "7"), null);
        assertEquals("status", 200, Integer.valueOf(r.status));
        Map<String, Object> out = body(r);
        assertEquals("action echoed", "get_live_streams", out.get("action"));
        List<Object> payload = (List<Object>) out.get("payload");
        assertEquals("payload parsed", "One", ((Map<String, Object>) payload.get(0)).get("name"));
        assertTrue("number lexical form kept", r.bodyText().contains("\"num\":1.0"));
        assertEquals("asked for as a catalogue, never a text", 1, Integer.valueOf(fetcher.catalogues));
        assertTrue("payload passed through verbatim", r.bodyText().contains("\"payload\":[{\"stream_id\":1,\"name\":\"One\",\"num\":1.0}]"));
        assertEquals("endpoint stripped and params encoded", "http://xc.example:8080/player_api.php?username=u%20u&password=p%26p&action=get_live_streams&category_id=7", fetcher.urls.get(0));
        assertEquals("default UA for panels", null, fetcher.headers.get(0).get("User-Agent"));

        WebBackend.Response info = backend.handle("GET", "/xtream", query("targetId", id, "username", "u u", "password", "p&p"), null);
        assertTrue("no action key value", body(info).containsKey("action") && body(info).get("action") == null);

        WebBackend.Response text = backend.handle("GET", "/xtream", query("targetId", id, "username", "x", "password", "y"), null);
        assertEquals("non-json payload kept as string", "Not JSON at all", body(text).get("payload"));

        // A raw tab, which the page could not read: the text is rebuilt, as for a small answer.
        fetcher.answers.put("http://xc.example:8080/player_api.php?username=t", "[{\"plot\":\"a\tb\"}]");
        WebBackend.Response sloppy = backend.handle("GET", "/xtream", query("targetId", id, "username", "t", "action", "get_series"), null);
        assertEquals("sloppy json is written again", "{\"action\":\"get_series\",\"payload\":[{\"plot\":\"a\\tb\"}]}", sloppy.bodyText());
        fetcher.answers.put("http://xc.example:8080/player_api.php?username=b", "\uFEFF[1, 2]");
        WebBackend.Response marked = backend.handle("GET", "/xtream", query("targetId", id, "username", "b", "action", "a\"b"), null);
        assertEquals("a byte order mark is dropped", "{\"action\":\"a\\\"b\",\"payload\":[1, 2]}", marked.bodyText());
        assertEquals("length of the pieces", marked.bodyBytes().length, Integer.valueOf((int) marked.bodyLength()));

        Caller page = new Caller(null, null);
        backend.handle("GET", "/xtream", query("targetId", id, "username", "b", "action", "get_series"), null, page);
        assertTrue("the fetcher knows who waits", fetcher.caller == page);

        fetcher.failure = new ProviderException(503, "Service Unavailable");
        WebBackend.Response failed = backend.handle("GET", "/xtream", query("targetId", id, "username", "u", "password", "p", "action", "get_vod_categories"), null);
        assertEquals("provider failure answered with 200", 200, Integer.valueOf(failed.status));
        assertEquals("error status in body", 503, Integer.valueOf(((Number) body(failed).get("status")).intValue()));
        assertEquals("error message", "Service Unavailable", body(failed).get("message"));
        assertTrue("no payload", !body(failed).containsKey("payload"));

        fetcher.failure = new ProviderException("connect", "ECONNREFUSED");
        WebBackend.Response test = backend.handle("GET", "/xtream", query("targetId", id, "username", "u", "password", "p", "connectionTest", "true"), null);
        Map<String, Object> failure = (Map<String, Object>) body(test).get("connectionFailure");
        assertEquals("kind", "connection", failure.get("kind"));
        assertEquals("canTryHttp", Boolean.TRUE, failure.get("canTryHttp"));
        assertEquals("connectionTest not forwarded", "http://xc.example:8080/player_api.php?username=u&password=p", fetcher.urls.get(fetcher.urls.size() - 1));

        fetcher.failure = new ProviderException("network", "ECONNRESET");
        WebBackend.Response reset = backend.handle("GET", "/xtream", query("targetId", id, "username", "u", "password", "p"), null);
        assertEquals("code surfaced", "Bad Gateway (ECONNRESET)", body(reset).get("message"));
        assertEquals("502", 502, Integer.valueOf(((Number) body(reset).get("status")).intValue()));
    }

    public void testXtreamUserAgentIsAHeaderForCatalogAndConnectionTests() {
        FakeFetcher fetcher = new FakeFetcher();
        fetcher.answers.put("http://synthetic.example/player_api.php?", "[]");
        WebBackend backend = new WebBackend(fetcher, "/api");
        String id = register(backend, "http://synthetic.example");
        for (String connectionTest : new String[] { "false", "true" }) {
            WebBackend.Response result = backend.handle("GET", "/xtream",
                query("targetId", id, "username", "synthetic-account", "password", "synthetic-secret",
                    "action", "get_live_categories", "userAgent", "  SyntheticPlayer/1.0  ", "connectionTest", connectionTest), null);
            assertEquals("successful response", 200, Integer.valueOf(result.status));
            int last = fetcher.urls.size() - 1;
            assertEquals("trimmed override in header", "SyntheticPlayer/1.0", fetcher.headers.get(last).get("User-Agent"));
            assertEquals("control parameters never sent to the provider",
                "http://synthetic.example/player_api.php?username=synthetic-account&password=synthetic-secret&action=get_live_categories",
                fetcher.urls.get(last));
        }
        backend.handle("GET", "/xtream", query("targetId", id, "username", "synthetic-account", "userAgent", "   "), null);
        int last = fetcher.urls.size() - 1;
        assertEquals("blank override uses the fetcher default", null, fetcher.headers.get(last).get("User-Agent"));
        assertEquals("blank override absent from query", "http://synthetic.example/player_api.php?username=synthetic-account", fetcher.urls.get(last));
    }

    @SuppressWarnings("unchecked")
    public void testStalkerProxy() {
        FakeFetcher fetcher = new FakeFetcher();
        fetcher.answers.put("http://portal.example/stalker_portal/server/load.php?", "{\"js\":{\"token\":\"abc\"}}");
        WebBackend backend = new WebBackend(fetcher, "/api");
        String id = register(backend, "http://portal.example/stalker_portal/server/load.php");

        WebBackend.Response handshake = backend.handle("GET", "/stalker",
            query("targetId", id, "macAddress", "00:1A:79:00:00:01", "type", "stb", "action", "handshake", "token", "OLDTOKEN", "skipConnectionGuard", "true"), null);
        assertEquals("status", 200, Integer.valueOf(handshake.status));
        assertEquals("action", "handshake", body(handshake).get("action"));
        assertEquals("payload", "abc", ((Map<String, Object>) ((Map<String, Object>) body(handshake).get("payload")).get("js")).get("token"));
        assertEquals("handshake carries the candidate token in the query and no guard flag",
            "http://portal.example/stalker_portal/server/load.php?type=stb&action=handshake&token=OLDTOKEN&JsHttpRequest=1-xml", fetcher.urls.get(0));
        Map<String, String> headers = fetcher.headers.get(0);
        assertEquals("cookie", "mac=00:1A:79:00:00:01; stb_lang=en_US@rg=dezzzz; timezone=Europe/Berlin", headers.get("Cookie"));
        assertEquals("authorization", "Bearer OLDTOKEN", headers.get("Authorization"));
        assertEquals("mag ua", StalkerIdentity.STALKER_MAG_USER_AGENT, headers.get("User-Agent"));

        WebBackend.Response channels = backend.handle("GET", "/stalker",
            query("targetId", id, "macAddress", "00:1A:79:00:00:01", "token", "T2", "serialNumber", "AB12", "type", "itv", "action", "create_link", "cmd", "ffrt http://x/1?a=b&c"), null);
        assertEquals("create_link url", "http://portal.example/stalker_portal/server/load.php?type=itv&action=create_link&cmd=ffrt%20http://x/1?a=b%26c&JsHttpRequest=1-xml", fetcher.urls.get(1));
        assertEquals("sn header", "AB12", fetcher.headers.get(1).get("SN"));
        assertTrue("cfduid cookie", fetcher.headers.get(1).get("Cookie").contains("__cfduid=ab12e030245495acd6ebfc1000000000"));
        assertEquals("token not in query", -1, Integer.valueOf(fetcher.urls.get(1).indexOf("T2")));
        assertEquals("status", 200, Integer.valueOf(channels.status));

        WebBackend.Response noMac = backend.handle("GET", "/stalker", query("targetId", id, "type", "stb", "action", "handshake"), null);
        assertTrue("no cookie without mac", !fetcher.headers.get(2).containsKey("Cookie"));
        assertEquals("ok", 200, Integer.valueOf(noMac.status));
    }
}
