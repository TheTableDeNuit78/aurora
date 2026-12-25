package fr.aurora.telephone.backend;

import java.nio.charset.Charset;
import java.security.GeneralSecurityException;
import java.security.PublicKey;
import java.security.Signature;
import java.util.Base64;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * What {@code aurora.json} says is the newest Aurora, once proven to be ours (APK-MOBILE.md, 3.4): a text
 * and its signature, by the key that signs the app itself. Whatever the phone then trusts is in that text:
 * the numbers, the two addresses, the size and the fingerprint of the page. Written by
 * {@code tools/PackUpdate.java}.
 */
public final class SignedUpdate {

    /** Not ours, or not readable; the message says which. */
    public static final class Refused extends Exception {
        private static final long serialVersionUID = 1L;

        Refused(String message) {
            super(message);
        }
    }

    /** Ten times the page of today, compressed. */
    static final long PAGE_LIMIT = 60L * 1024 * 1024;

    private static final Charset UTF8 = Charset.forName("UTF-8");
    private static final Pattern SHA256 = Pattern.compile("[0-9a-f]{64}");
    private static final Pattern ADDRESS = Pattern.compile("https?://\\S+");

    /** Minutes since 1970, as the app numbers itself: the page and the app of one making share it. */
    public final long version;
    /** The oldest app this page works in: the last change of the app's Android side. */
    public final long needs;
    public final String appUrl;
    public final String pageUrl;
    public final long pageSize;
    public final String pageSha256;

    private SignedUpdate(Map<?, ?> said) throws Refused {
        version = number(said, "version");
        needs = number(said, "needs");
        appUrl = matching(said, "app", ADDRESS);
        pageUrl = matching(said, "page", ADDRESS);
        pageSize = number(said, "size");
        pageSha256 = matching(said, "sha256", SHA256);
        if (needs > version) throw new Refused("it needs an app newer than its own");
        if (pageSize > PAGE_LIMIT) throw new Refused("its page is too large: " + pageSize);
    }

    /** @param key the one that signed the app that asks */
    public static SignedUpdate read(String text, PublicKey key) throws Refused {
        try {
            Map<?, ?> file = (Map<?, ?>) Json.parse(text);
            String signed = (String) file.get("signed");
            Signature signature = Signature.getInstance("SHA256withRSA");
            signature.initVerify(key);
            signature.update(signed.getBytes(UTF8));
            if (!signature.verify(Base64.getDecoder().decode((String) file.get("signature")))) {
                throw new Refused("signed by another key");
            }
            return new SignedUpdate((Map<?, ?>) Json.parse(signed));
        } catch (GeneralSecurityException | RuntimeException e) {
            throw new Refused("not readable: " + e);
        }
    }

    private static long number(Map<?, ?> said, String name) throws Refused {
        Object value = said.get(name);
        long number = value instanceof Number ? ((Number) value).longValue() : 0;
        if (number <= 0) throw new Refused("no " + name);
        return number;
    }

    private static String matching(Map<?, ?> said, String name, Pattern shape) throws Refused {
        Object value = said.get(name);
        if (!(value instanceof String) || !shape.matcher((String) value).matches()) throw new Refused("no " + name);
        return (String) value;
    }
}
