package io.github.rph.androidsinglecard;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.webkit.ConsoleMessage;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;

// 沿用已真机通过的 DSH ProcessBuilder/nativeLibraryDir 接头（AGPL-3.0）。
public final class SingleCardActivity extends Activity {
    private static final String TAG = "RPHSingleCard";
    private static final int PICK_CARD = 1;
    private WebView page;
    private ValueCallback<Uri[]> picker;
    private Process child;

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        page = new WebView(this);
        page.getSettings().setJavaScriptEnabled(true);
        WebView.setWebContentsDebuggingEnabled(true);
        page.setWebViewClient(new WebViewClient());
        page.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage message) {
                Log.i(TAG, "WEB " + message.message()); return true;
            }
            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback,
                    FileChooserParams params) {
                picker = callback;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] { "application/json", "image/png" });
                startActivityForResult(intent, PICK_CARD);
                Log.i(TAG, "FILE_PICKER_OPEN");
                return true;
            }
        });
        setContentView(page);
        page.loadData("<html><meta charset='utf-8'><p>正在启动单卡 Mock…</p></html>", "text/html", "UTF-8");
        new Thread(new Runnable() {
            @Override
            public void run() { startNode(); }
        }, "rph-single-card-node").start();
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == PICK_CARD && picker != null) {
            Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
            picker.onReceiveValue(uri == null ? null : new Uri[] { uri });
            picker = null;
            Log.i(TAG, "FILE_PICKER_RESULT uri=" + uri);
        }
    }

    private void copyAssets(String source, File target) throws Exception {
        String[] entries = getAssets().list(source);
        if (entries.length > 0) {
            if (!target.isDirectory() && !target.mkdirs()) throw new Exception("无法建立资源目录 " + target);
            for (String entry : entries) copyAssets(source + "/" + entry, new File(target, entry));
        } else {
            try (InputStream input = getAssets().open(source); FileOutputStream output = new FileOutputStream(target)) {
                byte[] buffer = new byte[8192]; int count;
                while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            }
        }
    }

    private void startNode() {
        try {
            File runtime = new File(getFilesDir(), "runtime");
            copyAssets("runtime", runtime);
            File node = new File(getApplicationInfo().nativeLibraryDir, "libnode.so");
            File program = new File(runtime, "packages/mobile-android/single-card/server.mjs");
            Log.i(TAG, "APP_START appPid=" + android.os.Process.myPid() + " nativeLibraryDir="
                + getApplicationInfo().nativeLibraryDir + " dataRoot=" + getFilesDir().getCanonicalPath());
            ProcessBuilder builder = new ProcessBuilder(node.getPath(), "--use-bundled-ca",
                program.getCanonicalPath(), getFilesDir().getCanonicalPath());
            builder.directory(runtime);
            builder.environment().put("NODE_OPTIONS", "--use-bundled-ca");
            builder.redirectErrorStream(true);
            child = builder.start();
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(child.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    Log.i(TAG, line);
                    if (line.startsWith("READY ")) {
                        final String url = line.substring(6);
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() { page.loadUrl(url); }
                        });
                    }
                }
            }
            final int exit = child.waitFor();
            Log.i(TAG, "NODE_EXIT exit=" + exit);
            runOnUiThread(new Runnable() {
                @Override
                public void run() { page.loadData("<p>Node 已退出，退出码 " + exit + "；请查看 RPHSingleCard 日志。</p>", "text/html", "UTF-8"); }
            });
        } catch (Exception error) {
            Log.e(TAG, "START_ERROR", error);
            runOnUiThread(new Runnable() {
                @Override
                public void run() { page.loadData("<p>启动失败；请查看 RPHSingleCard 日志。</p>", "text/html", "UTF-8"); }
            });
        }
    }

    @Override
    public void onDestroy() {
        if (child != null) child.destroy();
        page.destroy();
        super.onDestroy();
    }
}
