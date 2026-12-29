package fr.aurora.telephone.backend;

import static fr.aurora.telephone.backend.TestMain.assertEquals;
import static fr.aurora.telephone.backend.TestMain.assertTrue;

/** Who the app's own server answers: its page, nobody else. */
public class PageKeyTest {

    /** What the WebView sends back: the name and the value, never the attributes. */
    private static String sent(PageKey key) {
        return key.cookie().substring(0, key.cookie().indexOf(';'));
    }

    public void testThePageIsLetIn() {
        PageKey key = new PageKey();
        assertTrue("alone", key.opens(sent(key)));
        assertTrue("among others", key.opens("theme=dark; " + sent(key) + "; lang=fr"));
        assertTrue("after an old one", key.opens(sent(new PageKey()) + "; " + sent(key)));
    }

    public void testEverybodyElseIsKeptOut() {
        PageKey key = new PageKey();
        String right = sent(key);
        String value = right.substring(right.indexOf('=') + 1);
        char last = right.charAt(right.length() - 1);
        assertTrue("no cookie", !key.opens(null));
        assertTrue("empty", !key.opens(""));
        assertTrue("another cookie", !key.opens("theme=dark"));
        assertTrue("no value", !key.opens("aurora-page="));
        assertTrue("the name alone", !key.opens("aurora-page"));
        assertTrue("one letter wrong", !key.opens(right.substring(0, right.length() - 1) + (last == '0' ? '1' : '0')));
        assertTrue("one letter short", !key.opens(right.substring(0, right.length() - 1)));
        assertTrue("one letter more", !key.opens(right + "0"));
        assertTrue("under another name", !key.opens("other-page=" + value));
        assertTrue("the value alone", !key.opens(value));
        assertTrue("the one of another start", !key.opens(sent(new PageKey())));
    }

    public void testNoScriptReadsItAndNoOtherSiteSendsIt() {
        String cookie = new PageKey().cookie();
        assertTrue("32 random bytes", cookie.matches("aurora-page=[0-9a-f]{64}; .*"));
        assertEquals("its limits", "; Path=/; HttpOnly; SameSite=Strict", cookie.substring(cookie.indexOf(';')));
    }
}
