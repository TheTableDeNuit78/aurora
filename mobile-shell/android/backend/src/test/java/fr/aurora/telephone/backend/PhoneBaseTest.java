package fr.aurora.telephone.backend;

import static fr.aurora.telephone.backend.TestMain.assertEquals;
import static fr.aurora.telephone.backend.TestMain.assertTrue;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

/** The phone's database, asked as the page's worker asks it. */
public class PhoneBaseTest {

    private static final String PAGE = "page 1";

    private static File file() throws IOException {
        File folder = Files.createTempDirectory("phone-base").toFile();
        folder.deleteOnExit();
        return new File(folder, "aurora.db");
    }

    private static PhoneBase base() throws IOException {
        PhoneBase base = new PhoneBase(file().getPath());
        says(base, "CREATE TABLE films (id INTEGER PRIMARY KEY, name TEXT NOT NULL, note REAL)");
        return base;
    }

    private static WebBackend.Response asks(PhoneBase base, String worker, boolean inside, String sql, Object... values) {
        Map<String, Object> question = Json.object();
        question.put("w", worker);
        question.put("t", Boolean.valueOf(inside));
        question.put("s", sql);
        question.put("p", Arrays.asList(values));
        return base.answer(Json.write(question));
    }

    private static WebBackend.Response anew(PhoneBase base, String worker) {
        Map<String, Object> question = Json.object();
        question.put("w", worker);
        question.put("anew", Boolean.TRUE);
        return base.answer(Json.write(question));
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> body(WebBackend.Response answer) {
        return (Map<String, Object>) Json.parse(answer.bodyText());
    }

    private static Map<String, Object> says(PhoneBase base, String sql, Object... values) {
        WebBackend.Response answer = asks(base, PAGE, false, sql, values);
        assertEquals(sql + " " + answer.bodyText(), 200, answer.status);
        return body(answer);
    }

    private static String rows(PhoneBase base, String sql, Object... values) {
        return Json.write(says(base, sql, values).get("r"));
    }

    private static String why(WebBackend.Response answer) {
        return String.valueOf(body(answer).get("message"));
    }

    // ------------------------------------------------------------- what the computer's queries need
    public void testTheSearchOfTheComputerRuns() throws IOException {
        PhoneBase base = base();
        says(base, "CREATE VIRTUAL TABLE found USING fts5(name, tokenize = 'trigram remove_diacritics 1')");
        says(base, "INSERT INTO found(name) VALUES (?)", "Amélie Poulain");
        assertEquals("trigram", "[[\"Amélie Poulain\"]]", rows(base, "SELECT name FROM found WHERE found MATCH ?", "\"melie\""));
        assertEquals("json_each", "[[3]]", rows(base, "SELECT count(*) FROM json_each(?)", "[1,2,3]"));
        base.close();
    }

    public void testValuesComeBackAsTheyWere() throws IOException {
        PhoneBase base = base();
        String title = "« L’été » \"50%\"\n\\ 🎬";
        Map<String, Object> answer = says(base, "SELECT ? AS a, ? AS b, ? AS c, ? AS d, ? AS e", null, 1766484000000L, 7.5, title, -3);
        assertEquals("names", "[\"a\",\"b\",\"c\",\"d\",\"e\"]", Json.write(answer.get("c")));
        assertEquals("values", Json.write(Arrays.asList(Arrays.asList(null, 1766484000000L, 7.5, title, -3))), Json.write(answer.get("r")));
        // A whole number is one: « limit 5.0 » and a text column holding « 5.0 » are what it would be otherwise.
        assertEquals("whole", "[[\"integer\",\"real\"]]", rows(base, "SELECT typeof(?), typeof(?)", 5, 5.5));
        assertEquals("endless", "[[1e999,-1e999]]", rows(base, "SELECT 9e999, -9e999"));
        base.close();
    }

    public void testAWriteSaysWhatItChanged() throws IOException {
        PhoneBase base = base();
        Map<String, Object> added = says(base, "INSERT INTO films(id, name) VALUES (?, ?), (?, ?)", 7, "Un", 8, "Deux");
        assertEquals("added", "2 8", added.get("n") + " " + added.get("i"));
        assertEquals("changed", "1", String.valueOf(says(base, "UPDATE films SET note = ? WHERE id = ?", 9.5, 7).get("n")));
        assertEquals("nothing to change", "0", String.valueOf(says(base, "DELETE FROM films WHERE id = 1").get("n")));
        says(base, "UPDATE films SET note = 1");
        assertEquals("not a write", "0", String.valueOf(says(base, "CREATE TABLE series (id INTEGER)").get("n")));
        base.close();
    }

    public void testAKeptQuestionSeesANewColumn() throws IOException {
        PhoneBase base = base();
        says(base, "INSERT INTO films(id, name) VALUES (1, 'Un')");
        assertEquals("before", "[[1,\"Un\",null]]", rows(base, "SELECT * FROM films"));
        says(base, "ALTER TABLE films ADD COLUMN year INTEGER");
        assertEquals("after", "[[1,\"Un\",null,null]]", rows(base, "SELECT * FROM films"));
        base.close();
    }

    // ------------------------------------------------------------- a transaction
    public void testATransactionIsKeptWhole() throws IOException {
        PhoneBase base = base();
        assertEquals("begin", 200, asks(base, PAGE, false, "BEGIN IMMEDIATE").status);
        assertEquals("write", 200, asks(base, PAGE, true, "INSERT INTO films(id, name) VALUES (1, 'Un')").status);
        assertEquals("commit", 200, asks(base, PAGE, true, "COMMIT").status);
        assertEquals("kept", "[[1]]", rows(base, "SELECT count(*) FROM films"));
        base.close();
    }

    public void testAPageThatDiedInATransactionLeavesNothing() throws IOException {
        PhoneBase base = base();
        asks(base, "dead", false, "BEGIN IMMEDIATE");
        asks(base, "dead", true, "INSERT INTO films(id, name) VALUES (1, 'Un')");
        assertEquals("undone", "[[0]]", rows(base, "SELECT count(*) FROM films"));
        // It was only asleep: what it goes on writing would be half of a whole.
        WebBackend.Response late = asks(base, "dead", true, "INSERT INTO films(id, name) VALUES (2, 'Deux')");
        assertEquals("late", 409, late.status);
        assertEquals("late end", 409, asks(base, "dead", true, "COMMIT").status);
        assertEquals("nothing", "[[0]]", rows(base, "SELECT count(*) FROM films"));
        base.close();
    }

    public void testAPageThatWakesUpLeavesTheOtherItsTransaction() throws IOException {
        PhoneBase base = base();
        asks(base, "asleep", false, "BEGIN IMMEDIATE");
        asks(base, "asleep", true, "INSERT INTO films(id, name) VALUES (1, 'Un')");
        asks(base, PAGE, false, "BEGIN IMMEDIATE");
        asks(base, PAGE, true, "INSERT INTO films(id, name) VALUES (2, 'Deux')");
        assertEquals("not in the other's", 409, asks(base, "asleep", true, "INSERT INTO films(id, name) VALUES (3, 'Trois')").status);
        assertEquals("nor ends it", 409, asks(base, "asleep", true, "COMMIT").status);
        assertEquals("the other goes on", 200, asks(base, PAGE, true, "COMMIT").status);
        assertEquals("its film alone", "[[2]]", rows(base, "SELECT id FROM films"));
        base.close();
    }

    public void testAWorkerStartingAfreshLeavesItsOldTransaction() throws IOException {
        PhoneBase base = base();
        asks(base, PAGE, false, "BEGIN");
        asks(base, PAGE, true, "INSERT INTO films(id, name) VALUES (1, 'Un')");
        assertEquals("undone", "[[0]]", rows(base, "SELECT count(*) FROM films"));
        base.close();
    }

    // ------------------------------------------------------------- what goes wrong
    public void testAFailureSaysWhyAndTheNextQuestionPasses() throws IOException {
        PhoneBase base = base();
        String insert = "INSERT INTO films(id, name) VALUES (?, ?)";
        WebBackend.Response unknown = asks(base, PAGE, false, "SELECT nothing_there FROM films");
        assertEquals("unknown column", 500, unknown.status);
        assertTrue("its name: " + why(unknown), why(unknown).contains("nothing_there"));
        says(base, insert, 1, "Un");
        WebBackend.Response twice = asks(base, PAGE, false, insert, 1, "Un");
        assertEquals("the same film twice", 500, twice.status);
        assertTrue("which rule: " + why(twice), why(twice).contains("films.id"));
        says(base, insert, 2, "Deux");
        assertEquals("the values of the failed one are gone", 500, asks(base, PAGE, false, insert, 3).status);
        assertEquals("both", "[[1],[2]]", rows(base, "SELECT id FROM films ORDER BY id"));
        // The page tells a full disk from a damaged file by these words.
        says(base, "PRAGMA max_page_count = 8");
        String full = why(asks(base, PAGE, false, "INSERT INTO films(name) VALUES (hex(randomblob(100000)))"));
        assertTrue("a full disk: " + full, full.contains("database or disk is full"));
        base.close();
    }

    public void testWhatIsNotAQuestionIsRefused() throws IOException {
        PhoneBase base = base();
        List<String> wrong = Arrays.asList(null, "", "rien", "[]", "{}", "{\"w\":\"a\",\"s\":1,\"p\":[]}", "{\"w\":\"a\",\"s\":\"SELECT 1\"}");
        for (String body : wrong) assertEquals(String.valueOf(body), 400, base.answer(body).status);
        assertEquals("a value that is not one", 500, asks(base, PAGE, false, "SELECT ?", Arrays.asList(1)).status);
        assertEquals("bytes", 500, asks(base, PAGE, false, "SELECT x'00ff'").status);
        base.close();
    }

    public void testTheFileKeepsWhatWasWritten() throws IOException {
        File file = file();
        PhoneBase first = new PhoneBase(file.getPath());
        assertTrue("not opened before the first question", !file.exists());
        says(first, "CREATE TABLE films (id INTEGER)");
        says(first, "INSERT INTO films VALUES (4)");
        asks(first, PAGE, false, "BEGIN");
        asks(first, PAGE, true, "INSERT INTO films VALUES (5)");
        first.close();
        PhoneBase again = new PhoneBase(file.getPath());
        assertEquals("kept", "[[4]]", rows(again, "SELECT id FROM films"));
        assertEquals("the computer's settings", "[[\"wal\",1]]",
            rows(again, "SELECT (SELECT journal_mode FROM pragma_journal_mode), (SELECT foreign_keys FROM pragma_foreign_keys)"));
        again.close();
    }

    public void testTitlesThatLeaveGiveTheirRoomBack() throws IOException {
        File file = file();
        File beside = new File(file.getPath() + "-wal");
        PhoneBase base = new PhoneBase(file.getPath());
        says(base, "CREATE TABLE films (id INTEGER PRIMARY KEY, name TEXT)");
        says(base, "WITH RECURSIVE n(id) AS (SELECT 1 UNION ALL SELECT id + 1 FROM n WHERE id < ?) "
            + "INSERT INTO films SELECT id, hex(randomblob(500)) FROM n", 12000);
        assertTrue("written beside first: " + beside.length(), beside.length() > 2 * PhoneBase.MAX_WAL_BYTES);
        says(base, "UPDATE films SET name = 'Un' WHERE id = 1");
        assertTrue("what was beside is gone: " + beside.length(), beside.length() <= PhoneBase.MAX_WAL_BYTES);
        base.close();
        // As a day later. Nothing asks for the room: it comes with this SQLite, and a next one must keep it.
        base = new PhoneBase(file.getPath());
        long full = file.length();
        says(base, "DELETE FROM films WHERE id > 3000");
        says(base, "PRAGMA wal_checkpoint(TRUNCATE)");
        assertTrue("three quarters left: " + full + " then " + file.length(), file.length() < full * 0.3);
        assertEquals("the others stay", "[[3000,\"Un\"]]", rows(base, "SELECT count(*), min(name) FILTER (WHERE id = 1) FROM films"));
        base.close();
    }

    public void testAFileThatDoesNotOpenIsSaidNotErasedUntilThePageAsks() throws IOException {
        File file = file();
        Files.write(file.toPath(), new byte[8192]);
        Files.write(file.toPath(), "ceci n'est pas une base, mais un texte assez long pour en avoir l'air".getBytes("UTF-8"));
        long size = file.length();
        PhoneBase base = new PhoneBase(file.getPath());
        assertEquals("refused", 500, asks(base, PAGE, false, "SELECT 1").status);
        WebBackend.Response again = asks(base, PAGE, false, "SELECT 1");
        assertEquals("refused again", 500, again.status);
        assertTrue("in SQLite's words: " + why(again), why(again).contains("file is not a database"));
        assertEquals("left as it was", size, file.length());
        // Nothing still holds it: the next question starts a new one, with its settings and nothing of the old one beside.
        File beside = new File(file.getPath() + "-wal");
        Files.write(beside.toPath(), new byte[8192]);
        assertEquals("taken away", 200, anew(base, PAGE).status);
        assertTrue("nothing is left", !file.exists() && !beside.exists());
        assertEquals("a new one", "[[1]]", rows(base, "SELECT foreign_keys FROM pragma_foreign_keys"));
        base.close();
    }

    public void testWhatBeganInTheOldBaseNeverEndsInTheNewOne() throws IOException {
        PhoneBase base = base();
        assertEquals("asked by nobody", 400, base.answer("{\"anew\":true}").status);
        asks(base, "asleep", false, "BEGIN IMMEDIATE");
        asks(base, "asleep", true, "INSERT INTO films(id, name) VALUES (1, 'Un')");
        assertEquals("taken away", 200, anew(base, PAGE).status);
        assertEquals("late", 409, asks(base, "asleep", true, "COMMIT").status);
        assertEquals("empty", "[[0]]", rows(base, "SELECT count(*) FROM sqlite_master"));
        base.close();
    }
}
