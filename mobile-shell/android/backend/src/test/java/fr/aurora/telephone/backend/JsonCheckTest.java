package fr.aurora.telephone.backend;

import static fr.aurora.telephone.backend.TestMain.assertEquals;

import java.nio.charset.StandardCharsets;

/** {@link JsonCheck} says of the bytes what {@link Json#validate} says of the text, wherever they are cut. */
public class JsonCheckTest {

    private static final String[] DOCUMENTS = {
        "[{\"stream_id\":12,\"name\":\"Synthétique 🎬 \\u00e9 \\\"x\\\"\",\"rating\":\"7.5\",\"added\":null,\"plot\":\"a\\nb\\\\\"}]",
        " { \"user_info\" : { \"auth\" : 1 , \"ok\" : true , \"no\" : false } , \"list\" : [ ] , \"none\" : { } } ",
        "[0,-0,12,-3.25,1e5,1E+5,2.50e-10,0.1,\"\",[[1],[]],{\"a\":{\"b\":[null]}}]",
        "\"text\"", "null", "true", "false", "42", "-7", "0", "1.5", "3e8", "[]", "{}", "", "  ",
    };
    private static final String MARKS = "{}[]\",:\\/0123-+.eEtrufalsn \t\n\u0001é🎬";

    private static void assertSame(String text) {
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        JsonCheck whole = new JsonCheck();
        whole.read(bytes, 0, bytes.length);
        JsonCheck cut = new JsonCheck();
        for (int i = 0; i < bytes.length; i++) cut.read(bytes, i, i + 1);
        assertEquals("in one go: " + text, Json.validate(text), whole.valid());
        assertEquals("byte by byte: " + text, Json.validate(text), cut.valid());
    }

    public void testEveryDocumentAndEveryWayToBreakIt() {
        for (String document : DOCUMENTS) {
            assertSame(document);
            for (int at = 0; at <= document.length(); at++) {
                String before = document.substring(0, at);
                assertSame(before);
                if (at < document.length()) assertSame(before + document.substring(at + 1));
                for (int mark = 0; mark < MARKS.length(); mark++) {
                    assertSame(before + MARKS.charAt(mark) + document.substring(at));
                    if (at < document.length()) assertSame(before + MARKS.charAt(mark) + document.substring(at + 1));
                }
            }
        }
    }

    public void testTheSameNestingBound() {
        for (int levels = Json.MAX_DEPTH - 1; levels <= Json.MAX_DEPTH + 1; levels++) {
            assertSame("[".repeat(levels) + "]".repeat(levels));
            assertSame("{\"a\":".repeat(levels) + "1" + "}".repeat(levels));
        }
    }
}
