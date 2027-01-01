package io.github.rph.androidfull;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Base64;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONException;
import org.json.JSONObject;

/** One top-level document owns one channel. All provider IO runs serially off the UI thread. */
final class DocumentExport {
    private final Activity activity;
    private final int requestCode;
    private final WebMessagePort port;
    private final HandlerThread thread = new HandlerThread("rph-document-export");
    private final Handler worker;
    private volatile boolean closed;
    // UI thread only. Provider close can finish before the terminal reply reaches the port.
    private boolean pendingReply;
    private boolean picking;
    private OutputStream output;
    private long expected;
    private long written;

    DocumentExport(Activity activity, WebView page, String origin, int requestCode, WebMessagePort shell) throws IOException {
        this.activity = activity;
        this.requestCode = requestCode;
        StringBuilder script = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                activity.getAssets().open("export-bridge.js"), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) script.append(line).append('\n');
        }
        WebMessagePort[] channel = page.createWebMessageChannel();
        port = channel[0];
        thread.start();
        worker = new Handler(thread.getLooper());
        port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort receiver, WebMessage message) {
                if (closed) return;
                String data = message.getData();
                if ("!abort".equals(data)) pendingReply = false;
                worker.post(() -> receive(data));
            }
        });
        // addJavascriptInterface would expose a file-writing capability to every author frame.
        page.evaluateJavascript(script.toString(), ignored -> {
            if (!closed && page.getUrl() != null && (origin + "/rph-0.2").equals(page.getUrl().split("[?#]", 2)[0]))
                page.postWebMessage(new WebMessage("rph:export-v1", new WebMessagePort[] { channel[1], shell }), Uri.parse(origin));
        });
    }

    boolean awaitingReply() { return pendingReply; }

    private void reply(String data) {
        activity.runOnUiThread(() -> {
            if (closed) return;
            port.postMessage(new WebMessage(data));
            if ("saved".equals(data) || "cancelled".equals(data) || data.startsWith("error:")) pendingReply = false;
        });
    }

    private void receive(String data) {
        if (closed) return;
        if ("!abort".equals(data)) { reset(); return; }
        if (picking) { reply("error:BUSY"); return; }
        if (output == null) {
            try {
                JSONObject meta = new JSONObject(data);
                String fileName = meta.getString("fileName").trim().replace('/', '_').replace('\\', '_');
                String mime = meta.getString("mime");
                expected = meta.getLong("bytes");
                if (fileName.isEmpty() || expected < 0 || !mime.matches("[a-zA-Z0-9.+-]+/[a-zA-Z0-9.+-]+")) {
                    reply("error:INVALID_FILE"); return;
                }
                picking = true;
                Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(mime).putExtra(Intent.EXTRA_TITLE, fileName);
                activity.runOnUiThread(() -> {
                    if (closed) return;
                    pendingReply = true;
                    try { activity.startActivityForResult(picker, requestCode); }
                    catch (RuntimeException error) { worker.post(() -> fail("PICKER_UNAVAILABLE")); }
                });
            } catch (JSONException error) { reply("error:INVALID_FILE"); }
            return;
        }
        try {
            if ("!finish".equals(data)) {
                if (written != expected) { fail("TRANSFER_FAILED"); return; }
                output.close();
                output = null;
                reply("saved");
                return;
            }
            if (data.length() > 65536) { fail("TRANSFER_FAILED"); return; }
            byte[] bytes = Base64.decode(data, Base64.NO_WRAP);
            if (written + bytes.length > expected) { fail("TRANSFER_FAILED"); return; }
            output.write(bytes);
            written += bytes.length;
            reply(Long.toString(written));
        } catch (IOException | RuntimeException error) { fail("WRITE_FAILED"); }
    }

    void onResult(int request, int result, Intent data) {
        if (request != requestCode || closed) return;
        worker.post(() -> {
            if (!picking || closed) return;
            picking = false;
            if (result == Activity.RESULT_CANCELED) { reply("cancelled"); return; }
            Uri uri = data == null ? null : data.getData();
            if (result != Activity.RESULT_OK || uri == null || !"content".equals(uri.getScheme())) {
                fail("WRITE_FAILED"); return;
            }
            try {
                output = activity.getContentResolver().openOutputStream(uri, "wt");
                if (output == null) { fail("WRITE_FAILED"); return; }
                written = 0;
                reply("ready");
            } catch (IOException | RuntimeException error) { fail("WRITE_FAILED"); }
        });
    }

    private void fail(String code) { reset(); reply("error:" + code); }

    private void reset() {
        picking = false;
        if (output != null) {
            try { output.close(); } catch (IOException | RuntimeException ignored) {}
            output = null;
        }
    }

    void close() {
        closed = true;
        worker.post(this::reset);
        thread.quitSafely();
        port.close();
    }
}
