package fr.aurora.telephone.backend;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.Map;

/** A small file the app keeps for itself: the whole of it or the one before, whenever the phone goes off. */
final class JsonFile {

    private JsonFile() {}

    /** Empty when it was never written, or cannot be read. */
    @SuppressWarnings("unchecked")
    static Map<String, Object> read(File file) {
        try {
            Object value = Json.parse(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
            return value instanceof Map ? (Map<String, Object>) value : Json.object();
        } catch (IOException | RuntimeException e) {
            return Json.object();
        }
    }

    static void write(File file, Map<String, Object> value) throws IOException {
        File written = new File(file.getPath() + ".part");
        try {
            try (FileOutputStream out = new FileOutputStream(written)) {
                out.write(Json.write(value).getBytes(StandardCharsets.UTF_8));
                out.getFD().sync();
            }
            Files.move(written.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException e) {
            written.delete();
            throw e;
        }
    }
}
