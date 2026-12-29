package fr.aurora.telephone.backend;

import java.nio.charset.Charset;
import java.security.MessageDigest;
import java.security.SecureRandom;

/**
 * The secret that opens the app's own server. Any app of the phone can reach 127.0.0.1, and so can a
 * site open in the browser: without it, they could read the playlists and ask the provider in the
 * user's name.
 *
 * <p>A cookie, because the WebView then sends it by itself with every request of the page (its files,
 * its images, {@code /api}); no script can read it, no address carries it, and no other app has it.
 * New at every start of the app, never written by us nor logged.
 */
public final class PageKey {

    private static final Charset ASCII = Charset.forName("US-ASCII");
    private static final String NAME = "aurora-page";
    private static final int BYTES = 32;

    private final String key;

    public PageKey() {
        byte[] random = new byte[BYTES];
        new SecureRandom().nextBytes(random);
        StringBuilder hex = new StringBuilder(BYTES * 2);
        for (byte b : random) {
            hex.append(Character.forDigit((b >> 4) & 15, 16)).append(Character.forDigit(b & 15, 16));
        }
        key = hex.toString();
    }

    /** What the WebView is given before the page is opened (the value of a Set-Cookie header). */
    public String cookie() {
        return NAME + "=" + key + "; Path=/; HttpOnly; SameSite=Strict";
    }

    /** True when a request's Cookie header, null when it has none, carries the secret. */
    public boolean opens(String cookieHeader) {
        if (cookieHeader == null) return false;
        for (String pair : cookieHeader.split(";")) {
            int equals = pair.indexOf('=');
            if (equals > 0 && NAME.equals(pair.substring(0, equals).trim())
                && isKey(pair.substring(equals + 1).trim())) return true;
        }
        return false;
    }

    /** In the same time wherever the first wrong letter is: it cannot be guessed letter by letter. */
    private boolean isKey(String given) {
        return MessageDigest.isEqual(key.getBytes(ASCII), given.getBytes(ASCII));
    }
}
