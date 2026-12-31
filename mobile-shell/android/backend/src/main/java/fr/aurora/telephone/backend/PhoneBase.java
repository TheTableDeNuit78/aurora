package fr.aurora.telephone.backend;

import androidx.sqlite.SQLiteConnection;
import androidx.sqlite.SQLiteStatement;
import androidx.sqlite.driver.bundled.BundledSQLiteDriver;

import java.io.File;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * The phone's own database: the SQLite Google ships for apps (Android's own has no FTS5, which the
 * search needs). The page's worker asks it one statement at a time, and waits for each:
 * <pre>
 *   {"w": the worker, "t": it is inside a transaction, "s": one statement, "p": [its values]}
 *   {"c": [the columns], "r": [[the rows]], "n": rows changed, "i": the last row id}
 *   {"w": the worker, "anew": true}: the file is taken away, the next statement starts an empty one
 * </pre>
 * The page keeps the tables, their versions and every query: it is updated without the app. Here is
 * only what a page cannot do: keep the file, and undo the transaction of a page that died in it. A
 * damaged file is said, never erased by the app itself: the page knows if it has all it held.
 */
public final class PhoneBase {

    /** What a page may send at once: a catalogue is written in slices, never whole. */
    public static final int MAX_BODY_BYTES = 4 * 1024 * 1024;

    /** What SQLite writes back at once by itself (1,000 pages of 4 KB): past it, the file beside only takes room. */
    static final int MAX_WAL_BYTES = 4 * 1024 * 1024;

    private static final int MAX_READY = 128;
    /** SQLite keeps the count of the last write until the next one: any other statement changed nothing. */
    private static final Set<String> WRITES = Set.of("insert", "update", "delete", "replace", "with");

    private static final int INTEGER = 1;
    private static final int FLOAT = 2;
    private static final int TEXT = 3;
    private static final int NULL = 5;

    private final String path;
    /** Statements already compiled, the least used one closed first. */
    private final Map<String, SQLiteStatement> ready = new LinkedHashMap<String, SQLiteStatement>(64, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, SQLiteStatement> eldest) {
            if (size() <= MAX_READY) return false;
            eldest.getValue().close();
            return true;
        }
    };
    private SQLiteConnection db;
    /** Whose transaction it is, when one is open. */
    private String lastWorker;

    /** Nothing is opened before the first question: the app's start does not wait for it. */
    public PhoneBase(String path) {
        this.path = path;
    }

    /** One question, one answer; never throws for what the page sent. */
    public synchronized WebBackend.Response answer(String body) {
        final String worker;
        final String sql;
        final List<?> values;
        final boolean inside;
        final boolean anew;
        try {
            Map<?, ?> asked = (Map<?, ?>) Json.parse(body == null ? "" : body);
            worker = (String) asked.get("w");
            sql = (String) asked.get("s");
            values = (List<?>) asked.get("p");
            inside = Boolean.TRUE.equals(asked.get("t"));
            anew = Boolean.TRUE.equals(asked.get("anew"));
        } catch (Json.JsonException | ClassCastException e) {
            return refused(400, "Not a question for the database");
        }
        if (worker == null || !anew && (sql == null || values == null)) return refused(400, "Not a question for the database");
        try {
            if (anew) return takenAway();
            open();
            // Undone while its page slept: its writes would land one by one, or in another's transaction.
            boolean its = db.inTransaction() && worker.equals(lastWorker);
            if (inside && !its) return refused(409, "The transaction was undone");
            // Another worker, or the same one starting afresh: the one that opened it is gone.
            if (!inside && db.inTransaction()) run("ROLLBACK");
            lastWorker = worker;
            return new WebBackend.Response(200, "application/json; charset=utf-8", ask(sql, values));
        } catch (RuntimeException e) {
            // SQLiteException has another name on Android than on a computer: both are this.
            return refused(500, String.valueOf(e.getMessage()));
        }
    }

    public synchronized void close() {
        for (SQLiteStatement statement : ready.values()) statement.close();
        ready.clear();
        if (db != null) db.close(); // undoes what was not finished
        db = null;
    }

    /** The file itself last: an app killed before it still has a damaged one to say, never a new one beside old writes. */
    private WebBackend.Response takenAway() {
        close();
        for (String beside : new String[] {"-wal", "-shm", "-journal", ""}) {
            File file = new File(path + beside);
            if (!file.delete() && file.exists()) return refused(500, "The database cannot be taken away");
        }
        return WebBackend.json(200, Json.object());
    }

    /**
     * The settings of the computer's own database (libs/shared/database, connection.ts), and one for the room a phone
     * lacks: what a catalogue wrote beside the file does not stay there. The file itself shrinks when titles leave:
     * this SQLite is built with « auto_vacuum » on, and the page's questions cannot turn it off once a table exists.
     */
    private void open() {
        if (db != null) return;
        SQLiteConnection opened = new BundledSQLiteDriver().open(path);
        db = opened;
        try {
            for (String setting : new String[] {"busy_timeout = 5000", "journal_mode = WAL",
                "journal_size_limit = " + MAX_WAL_BYTES, "synchronous = NORMAL", "foreign_keys = ON", "cache_size = -16000",
                "temp_store = MEMORY"}) run("PRAGMA " + setting);
        } catch (RuntimeException e) {
            db = null;
            opened.close();
            throw e;
        }
    }

    private void run(String sql) {
        SQLiteStatement statement = db.prepare(sql);
        try {
            while (statement.step()) { /* a setting answers with its value */ }
        } finally {
            statement.close();
        }
    }

    private Utf8Sink ask(String sql, List<?> values) {
        SQLiteStatement statement = ready.remove(sql);
        if (statement == null) statement = db.prepare(sql);
        boolean whole = false;
        try {
            Utf8Sink answer = read(statement, sql, values);
            statement.reset();
            statement.clearBindings();
            whole = true;
            return answer;
        } finally {
            // One that failed is not kept: SQLite tells its failure again when it is reset.
            if (whole) ready.put(sql, statement);
            else statement.close();
        }
    }

    private Utf8Sink read(SQLiteStatement statement, String sql, List<?> values) {
        for (int at = 0; at < values.size(); at++) bind(statement, at + 1, values.get(at));
        // Before the columns are counted: a kept « SELECT * » learns here that its table has a new one.
        boolean row = statement.step();
        int columns = statement.getColumnCount();
        Utf8Sink out = new Utf8Sink();
        out.append("{\"c\":[");
        for (int column = 0; column < columns; column++) {
            if (column > 0) out.append(',');
            Json.write(statement.getColumnName(column), out);
        }
        out.append("],\"r\":[");
        for (boolean first = true; row; row = statement.step(), first = false) {
            out.append(first ? "[" : ",[");
            for (int column = 0; column < columns; column++) {
                if (column > 0) out.append(',');
                write(statement, column, out);
            }
            out.append(']');
        }
        out.append("],").append(columns == 0 && WRITES.contains(firstWord(sql)) ? written() : "\"n\":0,\"i\":0");
        return out.append('}');
    }

    private String written() {
        SQLiteStatement statement = db.prepare("SELECT changes(), last_insert_rowid()");
        try {
            statement.step();
            return "\"n\":" + statement.getLong(0) + ",\"i\":" + statement.getLong(1);
        } finally {
            statement.close();
        }
    }

    private static void bind(SQLiteStatement statement, int at, Object value) {
        if (value == null) {
            statement.bindNull(at);
        } else if (value instanceof Number) {
            double number = ((Number) value).doubleValue();
            // Up to there, a page's whole numbers are exact.
            if (number == Math.rint(number) && Math.abs(number) <= 1L << 53) statement.bindLong(at, (long) number);
            else statement.bindDouble(at, number);
        } else if (value instanceof String) {
            statement.bindText(at, (String) value);
        } else {
            throw new IllegalArgumentException("Value " + at + " is neither a number nor a text");
        }
    }

    private static void write(SQLiteStatement statement, int column, Utf8Sink out) {
        switch (statement.getColumnType(column)) {
            case NULL:
                out.append("null");
                break;
            case INTEGER:
                out.append(Long.toString(statement.getLong(column)));
                break;
            case FLOAT:
                double number = statement.getDouble(column);
                // JSON has no infinity; a page reads this one as such.
                out.append(Double.isInfinite(number) ? (number > 0 ? "1e999" : "-1e999") : Double.toString(number));
                break;
            case TEXT:
                Json.write(statement.getText(column), out);
                break;
            default:
                throw new IllegalStateException("Column " + statement.getColumnName(column) + " holds bytes, not a text");
        }
    }

    private static String firstWord(String sql) {
        String text = sql.trim();
        int end = 0;
        while (end < text.length() && Character.isLetter(text.charAt(end))) end++;
        return text.substring(0, end).toLowerCase(Locale.ROOT);
    }

    private static WebBackend.Response refused(int status, String why) {
        Map<String, Object> body = Json.object();
        body.put("message", why);
        body.put("status", Integer.valueOf(status));
        return WebBackend.json(status, body);
    }
}
