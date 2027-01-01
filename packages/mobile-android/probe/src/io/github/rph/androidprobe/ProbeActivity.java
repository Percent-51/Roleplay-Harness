package io.github.rph.androidprobe;

import android.app.Activity;
import android.os.Bundle;
import android.util.Log;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;

// ProcessBuilder/nativeLibraryDir 路线参考 dsh-tavern TavernService.java（AGPL-3.0）。
public final class ProbeActivity extends Activity {
    private static final String TAG = "RPHProbe";

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        String requestedMode = getIntent().getStringExtra("mode");
        final String mode = requestedMode == null ? "write" : requestedMode;
        new Thread(new Runnable() {
            @Override
            public void run() {
                runProbe(mode);
            }
        }, "rph-node-probe").start();
    }

    private void runProbe(String mode) {
        int exit = -1;
        try {
            File program = new File(getFilesDir(), "node-capability-probe.cjs");
            File database = new File(getFilesDir(), "proof.sqlite");
            try (InputStream source = getAssets().open("node-capability-probe.cjs");
                 FileOutputStream output = new FileOutputStream(program)) {
                byte[] buffer = new byte[8192];
                int count;
                while ((count = source.read(buffer)) != -1) {
                    output.write(buffer, 0, count);
                }
            }
            File node = new File(getApplicationInfo().nativeLibraryDir, "libnode.so");
            Log.i(TAG, "APP_START mode=" + mode + " appPid=" + android.os.Process.myPid()
                + " nativeLibraryDir=" + getApplicationInfo().nativeLibraryDir
                + " database=" + database.getPath());
            ProcessBuilder builder = new ProcessBuilder(node.getPath(), "--use-bundled-ca",
                program.getPath(), database.getPath(), mode);
            builder.directory(getFilesDir());
            builder.environment().put("NODE_OPTIONS", "--use-bundled-ca");
            builder.redirectErrorStream(true);
            Process child = builder.start();
            Log.i(TAG, "NODE_START mode=" + mode);
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                    child.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    Log.i(TAG, line);
                }
            }
            exit = child.waitFor();
        } catch (Exception error) {
            Log.e(TAG, "PROBE_ERROR mode=" + mode, error);
        }
        Log.i(TAG, "PROBE_DONE mode=" + mode + " exit=" + exit);
    }
}
