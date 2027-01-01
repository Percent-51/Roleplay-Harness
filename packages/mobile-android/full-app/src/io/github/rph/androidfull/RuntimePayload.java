package io.github.rph.androidfull;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.StandardCopyOption;
import java.util.Arrays;
import java.util.Map;

/** Install only the APK's program files. Never merge two releases in a live runtime. */
final class RuntimePayload {
    interface Assets {
        InputStream open(String path) throws IOException;
    }

    private static final String MARKER = "payload-manifest.json";
    private final Map<String, Long> inventory;
    private final byte[] marker;

    RuntimePayload(Map<String, Long> files, byte[] marker) throws IOException {
        if (files.isEmpty() || marker.length == 0 || files.containsKey(MARKER)) throw new IOException("程序清单无效");
        for (Map.Entry<String, Long> row : files.entrySet()) {
            if (row.getValue() < 0 || row.getKey().contains("\\") || row.getKey().contains(":")) throw new IOException("程序文件无效");
            for (String part : row.getKey().split("/", -1)) {
                if (part.isEmpty() || part.equals(".") || part.equals("..")) throw new IOException("程序路径无效");
            }
        }
        this.inventory = files;
        this.marker = marker;
    }

    private static boolean exists(File file) {
        return Files.exists(file.toPath(), LinkOption.NOFOLLOW_LINKS);
    }

    private boolean ready(File target) throws IOException {
        File stamp = new File(target, MARKER);
        if (!stamp.isFile() || stamp.length() != marker.length || !Arrays.equals(marker, Files.readAllBytes(stamp.toPath()))) return false;
        for (Map.Entry<String, Long> entry : inventory.entrySet()) {
            File file = new File(target, entry.getKey());
            if (!file.isFile() || file.length() != entry.getValue() || file.lastModified() > stamp.lastModified()) return false;
        }
        return true;
    }

    // These two directories contain only replaceable APK assets. Do not follow links.
    private static void clearSlot(File slot) throws IOException {
        if (!exists(slot)) return;
        if (Files.isDirectory(slot.toPath(), LinkOption.NOFOLLOW_LINKS)) {
            File[] children = slot.listFiles();
            if (children == null) throw new IOException("无法检查上次安装的程序文件");
            for (File child : children) clearSlot(child);
        }
        Files.delete(slot.toPath());
    }

    private static void move(File from, File to) throws IOException {
        Files.move(from.toPath(), to.toPath(), StandardCopyOption.ATOMIC_MOVE);
    }

    File prepare(File root, Assets assets) throws IOException {
        File active = new File(root, "runtime");
        File pending = new File(root, "runtime.installing");
        File previous = new File(root, "runtime.previous");
        if (!exists(active) && exists(previous)) move(previous, active);
        if (ready(active)) return active;
        clearSlot(pending);
        if (!pending.mkdir()) throw new IOException("无法建立临时安装目录");
        byte[] buffer = new byte[32768];
        for (Map.Entry<String, Long> entry : inventory.entrySet()) {
            File file = new File(pending, entry.getKey());
            File parent = file.getParentFile();
            if (!parent.isDirectory() && !parent.mkdirs()) throw new IOException("无法建立程序目录");
            try (InputStream input = assets.open(entry.getKey()); FileOutputStream output = new FileOutputStream(file)) {
                int count;
                while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            }
            if (file.length() != entry.getValue()) throw new IOException("程序资源没有完整写入");
        }
        try (FileOutputStream output = new FileOutputStream(new File(pending, MARKER))) {
            output.write(marker);
            output.getFD().sync();
        }
        if (!ready(pending)) throw new IOException("无法核实安装资源");
        clearSlot(previous);
        if (exists(active)) move(active, previous);
        try { move(pending, active); }
        catch (IOException error) {
            if (!exists(active) && exists(previous)) move(previous, active);
            throw error;
        }
        return active;
    }
}
