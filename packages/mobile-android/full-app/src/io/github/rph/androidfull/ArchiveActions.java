package io.github.rph.androidfull;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.webkit.WebMessagePort;
import android.widget.Toast;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/** The web document can request a dialog, never a path, session, grant or confirmation. */
final class ArchiveActions {
    private final FullAppActivity app;
    private final File receipt;
    private int request;
    private Job job;
    private volatile boolean closed;
    private volatile Process retiring;
    private final ArrayBlockingQueue<String> decision = new ArrayBlockingQueue<>(1);
    private AlertDialog dialog;

    private static final class Job {
        final String method;
        final WebMessagePort owner;
        final boolean output;
        final String undoId;
        final String id = UUID.randomUUID().toString();
        Job(String method, WebMessagePort owner, String undoId) {
            this.undoId = undoId;
            this.method = method;
            this.owner = owner;
            output = "exportSession".equals(method) || "backupLibrary".equals(method);
        }
    }

    ArchiveActions(FullAppActivity app) {
        this.app = app;
        receipt = new File(app.getFilesDir(), "maintenance.json");
    }

    // Read only the small private publication receipt, never a number from the web page.
    private String lastSnapshot() {
        if (!receipt.isFile()) return null;
        try {
            JSONObject last = new JSONObject(new String(Files.readAllBytes(receipt.toPath()), StandardCharsets.UTF_8));
            if (!"committed".equals(last.getString("state"))) return null;
            Object value = last.opt("snapshotId");
            if (value instanceof String && UUID.fromString((String) value).toString().equals(value)) return (String) value;
        } catch (Exception invalid) { /* Unconfirmed or unreadable receipts grant no undo action. */ }
        return null;
    }

    boolean picking() { return request != 0; }
    boolean busy() { return job != null; }
    boolean releasing(Process process) { return process != null && process == retiring; }
    void close() {
        closed = true;
        if (dialog != null) dialog.dismiss();
        decision.offer("cancel");
    }

    void recover() {
        if (busy() || closed) return;
        final String[] methods = { "prepareSafeMode", "backupLibrary", "restoreLibrary", "clearSafeMode", "rollbackSnapshot" };
        String[] names = { "安全启动", "导出整库维护快照", "从维护快照还原", "退出安全启动", "撤销上次还原或导入" };
        if (lastSnapshot() == null) names = java.util.Arrays.copyOf(names, 4);
        dialog = new AlertDialog.Builder(app).setTitle("备份与修复").setItems(names,
            (d, index) -> confirm(methods[index], null)).setNegativeButton("取消", null).show();
    }

    void open(WebMessagePort owner, String action) {
        if (owner == null || closed || busy()) return;
        switch (action) {
            case "maint-backup-library": confirm("backupLibrary", owner); break;
            case "maint-restore-library": confirm("restoreLibrary", owner); break;
            case "maint-export-session": confirm("exportSession", owner); break;
            case "maint-preflight-session": confirm("importSession", owner); break;
            case "maint-prepare-safe-mode": confirm("prepareSafeMode", owner); break;
            case "maint-clear-safe-mode": confirm("clearSafeMode", owner); break;
        }
    }

    private void confirm(String method, WebMessagePort owner) {
        if (closed || busy()) return;
        String title, detail;
        switch (method) {
            case "backupLibrary":
                title = "导出整库维护快照"; detail = "包含受管作品、存档、聊天原文、作品移除记录、分组、记忆、偏好和已保存的人设及头像，不含模型密钥。文件未加密，请妥善保管。"; break;
            case "restoreLibrary":
                title = "从维护快照还原";
                detail = "整库还原会替换当前受管数据，不会合并。备份后新增的作品和存档可能消失，已有进度、记忆、偏好、分组和作品移除记录会回到备份时的状态。"
                    + "\n\n本机密钥不变。还原前会留存快照，但有新进度后可能无法撤销。请先另存当前进度，只选同一工作区的可信 .rphx 文件。"; break;
            case "exportSession":
                title = "导出当前存档"; detail = "支持酒馆和增强酒馆，增强酒馆会包含分支。文件含聊天原文，未加密。活世界请用整库快照。"; break;
            case "importSession":
                title = "检查待导入档"; detail = "请选与当前作品匹配的 .rphx 存档。检查后会再请你确认，未经确认不会导入。"; break;
            case "prepareSafeMode":
                title = "安全启动";
                detail = "恢复中断的迁移，暂停加载插件。登记损坏的增强酒馆（AT）作品将暂时无法打开或编辑，原件和存档保留。"
                    + "若插件启用记录格式损坏，会隔离原记录，保留插件文件，退出安全启动后需逐个确认启用。"
                    + "本机凭据文件损坏时会在本机隔离原件，模型、翻译和媒体密钥需要重新设置。"
                    + "模型设置损坏时会保留原文件，清除损坏或失去主模型的配置；供应商目录损坏时将置空。目录或授权记录损坏时需重新授权。请核对接口和模型。用量记录损坏时将保留原件并重新记账，之前的用量请向服务方核对。"
                    + "\n\n引擎配置损坏时会隔离原文件。最近访问记录损坏时会清空列表；界面偏好损坏时会重置偏好并关闭“显示推荐行动”。原文件在本机保留。"; break;
            case "clearSafeMode":
                title = "退出安全启动";
                detail = "退出后按现有记录加载插件。若损坏的启用记录已隔离，请逐个确认启用插件。退出不会修复损坏的作品、放回已隔离的配置或撤销重置。故障未排除时可能再次启动失败。请先核对作品和存档。"; break;
            case "rollbackSnapshot":
                title = "撤销上次还原或导入"; detail = "用本机快照恢复当时涉及的文件，原有的损坏文件也会回来。检测到进度冲突时将拒绝覆盖。"; break;
            default: return;
        }
        String snapshot = method.equals("rollbackSnapshot") ? lastSnapshot() : null;
        if (method.equals("rollbackSnapshot") && snapshot == null) {
            reject("未取得可撤销的快照，请先核对原档和上次操作结果。");
            app.reopenAfterArchive();
            return;
        }
        Job next = new Job(method, owner, snapshot);
        job = next;
        AlertDialog.Builder ask = new AlertDialog.Builder(app).setTitle(title)
            .setMessage(detail + "\n\n将关闭故事并重新启动，请先保存正在编辑的内容。")
            .setNegativeButton("取消", (d, i) -> cancel())
            .setOnCancelListener(d -> cancel())
            .setPositiveButton("继续", (d, i) -> select(next));
        if (method.equals("restoreLibrary") && lastSnapshot() != null) {
            ask.setNeutralButton("改为撤销上次操作", (d, i) -> { job = null; confirm("rollbackSnapshot", owner); });
        }
        dialog = ask.show();
    }

    private void select(Job next) {
        if (next != job || closed) return;
        if (!next.output && !next.method.equals("restoreLibrary") && !next.method.equals("importSession")) {
            start(next, null); return;
        }
        Intent intent = new Intent(next.output ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE).setType(next.output ? "application/octet-stream" : "*/*");
        if (next.output) intent.putExtra(Intent.EXTRA_TITLE, next.method.equals("backupLibrary") ? "RPH-library.rphx" : "RPH-save.rphx");
        request = app.nextDocumentRequest();
        try { app.startActivityForResult(intent, request); }
        catch (RuntimeException error) { reject("无法打开系统文件选择器。"); }
    }

    boolean onResult(int code, int result, Intent data) {
        if (request == 0 || code != request || job == null || closed) return false;
        request = 0;
        if (result == Activity.RESULT_CANCELED) { job = null; return true; }
        Uri uri = data == null ? null : data.getData();
        if (result != Activity.RESULT_OK || uri == null || !"content".equals(uri.getScheme())) {
            reject("没有取得文件访问权，请重新选择。"); return true;
        }
        start(job, uri);
        return true;
    }

    private void cancel() {
        job = null;
        if (!closed) app.reopenAfterArchive();
    }

    private void reject(String detail) {
        request = 0; job = null;
        if (!closed) Toast.makeText(app, detail, Toast.LENGTH_LONG).show();
    }

    private void start(Job next, Uri uri) {
        if (!app.canStartArchive(next.owner)) {
            reject("当前故事正在处理其他操作，或页面已切换。请先核对进度。"); return;
        }
        retiring = app.detachForArchive();
        new Thread(() -> {
            if (retiring != null && !requestRelease(directory(next), next.id, retiring, () -> app.stopNode(retiring))) {
                app.afterPlay(() -> app.runOnUiThread(() -> finish(next, "本地服务未能交接，未开始维护。", false)));
                return;
            }
            // The same executor also owns startNode. A second Activity cannot race the transfer.
            app.afterPlay(() -> transfer(next, uri));
        }, "rph-archive-release").start();
    }

    static boolean requestRelease(File dir, String id, Process process, Runnable stop) {
        try {
            if (!dir.mkdir()) throw new IOException();
            writeLine(process, "archive:" + id);
            return true;
        } catch (IOException | SecurityException error) {
            // onDestroy delegates this child to us. Release it even if its page is gone
            // and the next Activity is already queued behind startNode().
            stop.run();
            return false;
        }
    }

    private File directory(Job next) { return new File(app.getFilesDir(), "transfer-" + next.id); }
    private static void writeLine(Process process, String line) throws IOException {
        OutputStream stream = process.getOutputStream();
        stream.write((line + "\n").getBytes(StandardCharsets.UTF_8)); stream.flush();
    }
    private long copy(InputStream from, OutputStream to) throws IOException {
        try (InputStream input = from; OutputStream output = to) {
            if (input == null || output == null) throw new IOException();
            long size = 0;
            byte[] buffer = new byte[65536];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (closed) throw new IOException();
                output.write(buffer, 0, count); size += count;
            }
            output.flush();
            return size;
        }
    }

    private void transfer(Job next, Uri uri) {
        File dir = directory(next), file = new File(dir, "archive.rphx");
        boolean changed = false;
        String detail;
        try {
            if (closed) return;
            boolean linked = retiring != null;
            if (linked ? retiring.exitValue() != 0 || !new File(dir, "closed.json").isFile() : !dir.mkdir())
                throw new IOException("release");
            if (uri != null && !next.output) {
                try (InputStream input = app.getContentResolver().openInputStream(uri)) {
                    copy(input, new FileOutputStream(file));
                }
            }
            if (closed) return;
            JSONObject result = run(next, linked, next.undoId);
            if (!result.getBoolean("ok")) detail = describe(next.method, result.optString("code"));
            else if (next.output) {
                try (FileInputStream input = new FileInputStream(file)) {
                    long bytes = copy(input, app.getContentResolver().openOutputStream(uri, "wt"));
                    if (bytes != result.getLong("bytes")) throw new IOException();
                    detail = "系统文件已保存（" + bytes + " 字节）。请妥善保管。";
                }
            } else {
                Object previous = result.opt("snapshotId");
                changed = !next.method.equals("rollbackSnapshot") && previous instanceof String && previous.equals(lastSnapshot());
                int retained = result.optInt("retainedUnreadableSt", 0);
                detail = retained > 0 ? "备份中的资料已还原。本机另有 " + retained
                    + " 个损坏的酒馆存档留在原处，未修复。请保留原件。" : "操作已完成。";
            }
        } catch (Exception error) {
            detail = next.output ? "未能确认文件保存完整，请勿用这个文件还原。" :
                "无法确认操作已完成。请核对空间、文件权限和重开的数据，勿重复提交。";
        } finally {
            // Only this job's private staging files, never the selected document or recovery snapshot.
            file.delete(); new File(dir, "closed.json").delete(); new File(dir, "receipt.tmp").delete(); dir.delete();
        }
        String message = detail;
        boolean undo = changed;
        app.runOnUiThread(() -> finish(next, message, undo));
    }

    private JSONObject run(Job next, boolean linked, String snapshot) throws Exception {
        Process worker = app.launchArchive(next.id, next.method, linked, snapshot);
        try (BufferedReader lines = new BufferedReader(new InputStreamReader(worker.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            JSONObject result = null;
            boolean requested = false;
            while ((line = lines.readLine()) != null) {
                if (result != null) throw new IOException();
                JSONObject event = new JSONObject(line);
                if (event.has("plan")) {
                    if (requested || !"importSession".equals(next.method)) throw new IOException();
                    requested = true;
                    JSONObject plan = event.getJSONObject("plan");
                    decision.clear();
                    app.runOnUiThread(() -> askImport(plan));
                    String choice = closed ? null : decision.poll(180, TimeUnit.SECONDS);
                    writeLine(worker, choice == null ? "cancel" : choice);
                } else result = event;
            }
            int code = worker.waitFor();
            if (result == null || (code == 0) != result.getBoolean("ok")) throw new IOException();
            return result;
        } finally {
            try { worker.getOutputStream().close(); }
            finally { if (worker.isAlive()) worker.waitFor(); }
        }
    }

    private void askImport(JSONObject plan) {
        if (closed) { decision.offer("cancel"); return; }
        try {
            JSONArray choices = plan.getJSONArray("choices");
            String coverage = plan.optString("stageCoverage");
            String progress = coverage.equals("legacy-unknown")
                ? "旧版增强酒馆单档未包含作者面板进度。如需保留，请先取消，在原机用新版重新导出，或使用整库备份。\n\n"
                : coverage.equals("complete") ? "来档面板数据库：" + plan.getInt("stageDatabases") + " 个\n" : "";
            String details = progress + "作品：" + plan.getString("workId") + "\n存档：" + plan.getString("sessionId")
                + "\n共 " + plan.getInt("branches") + " 个分支";
            // The native list replaces the message area. Keep the warning in
            // the scrollable message and bind only the choices in this plan.
            AlertDialog.Builder ask = new AlertDialog.Builder(app).setTitle("确认导入此存档？").setMessage(details)
                .setNegativeButton("取消", (d, which) -> decision.offer("cancel"))
                .setOnCancelListener(d -> decision.offer("cancel"));
            if (!plan.getBoolean("conflict")) {
                ask.setPositiveButton("确认导入", (d, which) -> decision.offer("accept"));
            } else for (int i = 0; i < choices.length(); ++i) {
                String code = choices.getString(i);
                if (code.equals("keep-both-branch")) ask.setPositiveButton("保留双方", (d, which) -> decision.offer(code));
                if (code.equals("replace-with-pre-snapshot")) ask.setNeutralButton("先快照再替换", (d, which) -> decision.offer(code));
            }
            dialog = ask.show();
        } catch (Exception error) { decision.offer("cancel"); }
    }

    static String describe(String method, String code) {
        switch (code) {
            case "TRANSFER_RECEIPT_UNKNOWN": return "操作可能已经生效，但未能保存完成回执。请重新打开，核对作品、存档和最新进度，不要重复操作。";
            case "TRANSFER_CANCELLED": return "已取消导入。";
            case "TRANSFER_BUSY": return "资料库正被占用，不能维护。请等原操作结束。";
            case "TRANSFER_STALE": return "资料已变化或确认已过期。请重新打开，核对并另存最新进度，再决定是否重新检查备份。";
            case "TRANSFER_PERSONAS": return "人设目录缺失或与当前身份不一致。请保留原资料，核对包含人设和偏好的完整备份。";
            case "TRANSFER_LIBRARY_REMOVALS":
            case "TRANSFER_LIBRARY_GROUPS":
                String index = "TRANSFER_LIBRARY_REMOVALS".equals(code) ? "作品移除记录" : "作品分组";
                return "backupLibrary".equals(method)
                    ? "本机的" + index + "损坏，未能导出整库快照。请保全本机资料，核对损坏前的完整备份。"
                    : "快照中的" + index + "损坏，未还原。请改选损坏前的完整备份。";
            case "TRANSFER_LWN": return "活世界的剧情、存档目录或提交记录不匹配。请保留原资料，改用完整的整库备份。";
            case "TRANSFER_LWN_UNBOUND": return "旧版活世界存档缺少换机所需的归属记录，请保留原机资料。";
            case "TRANSFER_REGISTRY": return "无法核实导入作品的恢复登记。请保留原资料，使用安全启动检查其他作品。";
            case "TRANSFER_PLUGIN_STATE": return "插件启用记录损坏，仍处于安全启动。请再次选择「安全启动」并确认，隔离原记录后再退出安全启动。";
            case "TRANSFER_WORKSPACE": return "无法确认资料属于同一工作区。请核对快照来源；跨工作区迁移酒馆或增强酒馆存档时，请逐档导出和导入。";
            case "TRANSFER_ST_SESSION": return "本机酒馆存档损坏，未能备份整库。请保留应用数据，先逐档导出仍能读取的进度。";
            case "TRANSFER_ST_COLLISION": return "本机有损坏的酒馆存档与备份同名，未还原。请保留应用数据，先在另一台设备核对备份。";
            case "TRANSFER_WORK":
                if ("backupLibrary".equals(method)) return "本机作品登记或素材不完整，无法导出整库快照。请保全本机资料，用安全启动核对作品和原件。";
                if ("restoreLibrary".equals(method)) return "无法核实快照中的作品或素材。请核对来源，改选作品完整的备份。";
                return "请先打开版本匹配的酒馆或增强酒馆存档，核对作品和素材是否完整。活世界预览请用整库快照。";
            case "TRANSFER_SECRET": return "资料可能含密钥或其他凭据，已停止。请勿分享文件；在来源设备排查敏感内容，移除后再导出。";
            case "TRANSFER_INTEGRITY": return "未通过完整性检查，请核对备份文件。";
            default: return "维护未完成，请核对原档和备份。";
        }
    }

    private void finish(Job next, String message, boolean undo) {
        if (closed || job != next) return;
        retiring = null; job = null;
        if (dialog != null) dialog.dismiss();
        AlertDialog.Builder done = new AlertDialog.Builder(app).setTitle("备份与修复").setMessage(message)
            .setCancelable(false).setPositiveButton("重新打开", (d, i) -> app.reopenAfterArchive());
        if (undo) done.setNeutralButton("撤销本次操作", (d, i) -> confirm("rollbackSnapshot", null));
        dialog = done.show();
    }
}
