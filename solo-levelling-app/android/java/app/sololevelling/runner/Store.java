package app.sololevelling.runner;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

/** Small texts under a name, in the app's private folder. A text is replaced whole or not at all. */
final class Store {
    private final File folder;

    Store(File folder) {
        this.folder = folder;
        folder.mkdirs();
    }

    private File file(String name, String ending) {
        if (name == null || !name.matches("[a-z_]{1,40}")) throw new IllegalArgumentException("no such name");
        return new File(folder, name + ending);
    }

    /** The text, or null when there is none. */
    synchronized String read(String name) {
        File from = file(name, ".json");
        if (!from.exists()) return null;
        try (FileInputStream in = new FileInputStream(from)) {
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            byte[] part = new byte[16 * 1024];
            for (int n; (n = in.read(part)) != -1; ) all.write(part, 0, n);
            return new String(all.toByteArray(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            return null;
        }
    }

    /** On disk before this returns, because Strava may accept each sign-in only once. */
    synchronized boolean write(String name, String text) {
        File to = file(name, ".json"), part = file(name, ".part");
        try (FileOutputStream out = new FileOutputStream(part)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        } catch (IOException e) {
            part.delete();
            return false;
        }
        return part.renameTo(to);
    }

    synchronized void remove(String name) {
        file(name, ".json").delete();
        file(name, ".part").delete();
    }
}
