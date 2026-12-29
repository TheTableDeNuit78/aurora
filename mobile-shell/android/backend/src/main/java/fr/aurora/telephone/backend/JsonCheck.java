package fr.aurora.telephone.backend;

/**
 * {@link Json#validate} for a body still coming in: the same grammar, read from its bytes, keeping
 * nothing but where it stands. A catalogue of tens of MB is checked while it is stored, and never
 * becomes a String. UTF-8 only: a byte above 0x7F can only belong to a string.
 */
final class JsonCheck {

    private static final int WRONG = -1;
    /** Before a value; in a list or an object just opened, which may close at once; before a key; before its colon. */
    private static final int VALUE = 0, IN_ARRAY = 1, IN_OBJECT = 2, KEY = 3, COLON = 4;
    private static final int AFTER_VALUE = 5;
    private static final int STRING = 6, ESCAPE = 7, HEX = 8, WORD = 9;
    private static final int MINUS = 10, ZERO = 11, INTEGER = 12, POINT = 13, FRACTION = 14, E = 15, E_SIGN = 16, EXPONENT = 17;

    private final boolean[] objects = new boolean[Json.MAX_DEPTH];
    private int depth;
    private int state = VALUE;
    private boolean key;
    private String word;
    /** Letters read of {@link #word}, or hex digits still to come. */
    private int count;

    void read(byte[] bytes, int from, int to) {
        for (int i = from; i < to && state != WRONG; i++) {
            if (state == STRING) {
                while (i < to && isPlain(bytes[i])) i++;
                if (i == to) return;
            }
            state = after(bytes[i]);
        }
    }

    /** What was read is one whole JSON document. */
    boolean valid() {
        return depth == 0 && (state == AFTER_VALUE || state == ZERO || state == INTEGER || state == FRACTION || state == EXPONENT);
    }

    private int after(byte c) {
        switch (state) {
            case STRING:
                if (c == '"') return key ? COLON : AFTER_VALUE;
                return c == '\\' ? ESCAPE : WRONG;
            case ESCAPE:
                count = 4;
                return c == 'u' ? HEX : "\"\\/bfnrt".indexOf(c) >= 0 ? STRING : WRONG;
            case HEX:
                if (!isDigit(c) && !(c >= 'a' && c <= 'f') && !(c >= 'A' && c <= 'F')) return WRONG;
                return --count == 0 ? STRING : HEX;
            case WORD:
                if (c != word.charAt(count)) return WRONG;
                return ++count == word.length() ? AFTER_VALUE : WORD;
            case MINUS:
                return c == '0' ? ZERO : isDigit(c) ? INTEGER : WRONG;
            case ZERO:
            case INTEGER:
                if (state == INTEGER && isDigit(c)) return INTEGER;
                return c == '.' ? POINT : c == 'e' || c == 'E' ? E : afterValue(c);
            case POINT:
                return isDigit(c) ? FRACTION : WRONG;
            case FRACTION:
                return isDigit(c) ? FRACTION : c == 'e' || c == 'E' ? E : afterValue(c);
            case E:
                return c == '+' || c == '-' ? E_SIGN : isDigit(c) ? EXPONENT : WRONG;
            case E_SIGN:
                return isDigit(c) ? EXPONENT : WRONG;
            case EXPONENT:
                return isDigit(c) ? EXPONENT : afterValue(c);
            case AFTER_VALUE:
                return afterValue(c);
            default:
                return isSpace(c) ? state : opening(c);
        }
    }

    private int opening(byte c) {
        if (state == COLON) return c == ':' ? VALUE : WRONG;
        if (state == IN_ARRAY && c == ']' || state == IN_OBJECT && c == '}') return close();
        key = state == IN_OBJECT || state == KEY;
        if (c == '"') return STRING;
        if (key) return WRONG;
        switch (c) {
            case '{':
            case '[':
                if (depth == Json.MAX_DEPTH) return WRONG;
                objects[depth++] = c == '{';
                return c == '{' ? IN_OBJECT : IN_ARRAY;
            case 't':
                return word("true");
            case 'f':
                return word("false");
            case 'n':
                return word("null");
            case '-':
                return MINUS;
            case '0':
                return ZERO;
            default:
                return isDigit(c) ? INTEGER : WRONG;
        }
    }

    private int afterValue(byte c) {
        if (isSpace(c)) return AFTER_VALUE;
        if (depth == 0) return WRONG;
        boolean object = objects[depth - 1];
        if (c == ',') return object ? KEY : VALUE;
        return c == (object ? '}' : ']') ? close() : WRONG;
    }

    private int close() {
        depth--;
        return AFTER_VALUE;
    }

    private int word(String word) {
        this.word = word;
        count = 1;
        return WORD;
    }

    /** Inside a string: neither its end, an escape, nor a raw control character. */
    private static boolean isPlain(byte c) {
        return (c >= 0x20 || c < 0) && c != '"' && c != '\\';
    }

    private static boolean isDigit(byte c) {
        return c >= '0' && c <= '9';
    }

    private static boolean isSpace(byte c) {
        return c == ' ' || c == '\t' || c == '\n' || c == '\r';
    }
}
