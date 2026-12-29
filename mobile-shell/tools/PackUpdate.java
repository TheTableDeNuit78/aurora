import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.cert.Certificate;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import java.util.zip.Deflater;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;

/**
 * Makes what the app looks for on GitHub (APK-MOBILE.md, 3.4), with the key that signed it: the page alone,
 * and aurora.json, which says what is newest and proves it. JDK 17, nothing else:
 *
 * <pre>java mobile-shell/tools/PackUpdate.java &lt;app.apk&gt; &lt;version&gt; &lt;needs&gt; &lt;address&gt; &lt;out&gt;</pre>
 *
 * The page is the one inside the app. {@code version}: the app's own number. {@code needs}: the oldest app
 * this page works in. {@code address}: where the files of {@code out} will be, ending with « / ». The key:
 * the four TVSHELL_* variables of build.gradle. For a trial, a folder may stand for the app: its files are
 * the page. Read on the phone by SignedUpdate.java. Exit 0: made and read again. 1: refused, and why.
 */
public final class PackUpdate {

    private static final String PAGE = "assets/www/";
    private static final String RELEASES = "/releases/";

    private static final class Refused extends Exception {
        private static final long serialVersionUID = 1L;

        Refused(String message) {
            super(message);
        }
    }

    public static void main(String[] args) throws Exception {
        try {
            if (args.length != 5) throw new Refused("usage : PackUpdate.java <app.apk> <numéro> <besoin> <adresse/> <dossier>");
            pack(new File(args[0]), Long.parseLong(args[1]), Long.parseLong(args[2]), args[3], Path.of(args[4]));
        } catch (Refused e) {
            System.err.println("REFUSÉ : " + e.getMessage());
            System.exit(1);
        }
    }

    private static void pack(File source, long version, long needs, String address, Path out) throws Exception {
        if (needs <= 0 || needs > version) throw new Refused("le besoin (" + needs + ") est plus neuf que l’app (" + version + ")");
        if (!address.matches("https?://[^\\s\"\\\\]+/")) throw new Refused("l’adresse doit finir par « / » : " + address);
        char[] password = variable("TVSHELL_KEYSTORE_PASSWORD").toCharArray();
        KeyStore store = KeyStore.getInstance(new File(variable("TVSHELL_KEYSTORE_PATH")), password);
        String alias = variable("TVSHELL_KEY_ALIAS");
        PrivateKey key = (PrivateKey) store.getKey(alias, variable("TVSHELL_KEY_PASSWORD").toCharArray());
        Certificate certificate = store.getCertificate(alias);
        if (key == null || certificate == null) throw new Refused("pas de clé « " + alias + " » dans ce fichier");

        Files.createDirectories(out);
        Map<String, byte[]> files = source.isDirectory() ? ofFolder(source.toPath()) : ofApp(source, version, address, certificate);
        if (!files.containsKey("index.html")) throw new Refused("pas de page dedans");
        byte[] page = zip(files);
        String pageName = "page-" + version + ".zip";
        String appName = "Aurora-" + version + ".apk";
        Files.write(out.resolve(pageName), page);
        if (!source.isDirectory()) Files.copy(source.toPath(), out.resolve(appName), StandardCopyOption.REPLACE_EXISTING);

        String signed = "{\"version\":" + version + ",\"needs\":" + needs + ",\"app\":\"" + address + appName
            + "\",\"page\":\"" + address + pageName + "\",\"size\":" + page.length + ",\"sha256\":\"" + sha256(page) + "\"}";
        Signature signature = Signature.getInstance("SHA256withRSA");
        signature.initSign(key);
        signature.update(signed.getBytes(StandardCharsets.UTF_8));
        String said = "{\"signed\":\"" + signed.replace("\"", "\\\"") + "\",\"signature\":\"" + Base64.getEncoder().encodeToString(signature.sign()) + "\"}\n";
        Path news = out.resolve("aurora.json");
        Files.writeString(news, said);

        readAgain(news, out.resolve(pageName), signed, certificate, files.size());
        System.out.println(pageName + " : " + files.size() + " fichiers, " + page.length + " octets");
        System.out.println("aurora.json : numéro " + version + ", pour les apps à partir du numéro " + needs);
    }

    private static String variable(String name) throws Refused {
        String value = System.getenv(name);
        if (value == null || value.isEmpty()) throw new Refused("pas de clé : il manque " + name);
        return value;
    }

    // -------------------------------------------------------------- the page
    private static Map<String, byte[]> ofFolder(Path folder) throws IOException {
        Map<String, byte[]> files = new TreeMap<>();
        List<Path> paths;
        try (Stream<Path> all = Files.walk(folder)) {
            paths = all.filter(Files::isRegularFile).collect(Collectors.toList());
        }
        for (Path path : paths) files.put(folder.relativize(path).toString().replace('\\', '/'), Files.readAllBytes(path));
        return files;
    }

    /** The page of this app, after the checks that would otherwise be made by every phone, in silence. */
    private static Map<String, byte[]> ofApp(File app, long version, String address, Certificate certificate) throws Exception {
        if (!contains(Files.readAllBytes(app.toPath()), certificate.getEncoded())) throw new Refused("cette app est signée par une autre clé");
        Map<String, byte[]> files = new TreeMap<>();
        byte[] manifest = null;
        try (ZipFile zip = new ZipFile(app)) {
            for (ZipEntry entry : zip.stream().collect(Collectors.toList())) {
                String name = entry.getName();
                boolean ofPage = name.startsWith(PAGE) && !entry.isDirectory();
                if (!ofPage && !name.equals("AndroidManifest.xml")) continue;
                byte[] content;
                try (InputStream in = zip.getInputStream(entry)) {
                    content = in.readAllBytes();
                }
                if (ofPage) files.put(name.substring(PAGE.length()), content);
                else manifest = content;
            }
        }
        if (manifest == null) throw new Refused("ce fichier n’est pas une app Android");
        int releases = address.indexOf(RELEASES);
        if (releases < 0) throw new Refused("l’adresse n’est pas celle d’une version déposée sur GitHub : " + address);
        String looked = address.substring(0, releases) + RELEASES + "latest/download/aurora.json";
        if (!contains(manifest, looked.getBytes(StandardCharsets.UTF_16LE)) && !contains(manifest, looked.getBytes(StandardCharsets.UTF_8))) {
            throw new Refused("cette app ne regarde pas à " + looked);
        }
        byte[] number = ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putInt(Math.toIntExact(version)).array();
        if (!contains(manifest, number)) throw new Refused("cette app n’a pas le numéro " + version);
        return files;
    }

    private static boolean contains(byte[] all, byte[] part) {
        search:
        for (int at = 0; at <= all.length - part.length; at++) {
            for (int i = 0; i < part.length; i++) {
                if (all[at + i] != part[i]) continue search;
            }
            return true;
        }
        return false;
    }

    /** The same page always gives the same bytes: in order, without a date. */
    private static byte[] zip(Map<String, byte[]> files) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ZipOutputStream out = new ZipOutputStream(bytes)) {
            out.setLevel(Deflater.BEST_COMPRESSION);
            for (Map.Entry<String, byte[]> file : files.entrySet()) {
                ZipEntry entry = new ZipEntry(file.getKey());
                entry.setTime(0);
                out.putNextEntry(entry);
                out.write(file.getValue());
                out.closeEntry();
            }
        }
        return bytes.toByteArray();
    }

    private static String sha256(byte[] bytes) throws Exception {
        StringBuilder hex = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(bytes)) hex.append(String.format("%02x", b));
        return hex.toString();
    }

    // ------------------------------------------------------------ read again
    /** What was written, as a phone reads it. */
    private static void readAgain(Path news, Path page, String signed, Certificate certificate, int count) throws Exception {
        String said = Files.readString(news);
        int middle = said.indexOf("\",\"signature\":\"");
        String text = said.substring("{\"signed\":\"".length(), middle).replace("\\\"", "\"");
        String proof = said.substring(middle + "\",\"signature\":\"".length(), said.lastIndexOf('"'));
        Signature signature = Signature.getInstance("SHA256withRSA");
        signature.initVerify(certificate.getPublicKey());
        signature.update(text.getBytes(StandardCharsets.UTF_8));
        if (!text.equals(signed) || !signature.verify(Base64.getDecoder().decode(proof))) throw new Refused("aurora.json ne se relit pas");
        if (!text.contains(sha256(Files.readAllBytes(page)))) throw new Refused("la page écrite n’est pas celle annoncée");
        try (ZipFile zip = new ZipFile(page.toFile())) {
            if (zip.size() != count || zip.getEntry("index.html") == null) throw new Refused("la page écrite n’est pas entière");
        }
    }
}
