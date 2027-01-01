using System;
using System.IO;
using System.IO.Compression;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Linq;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Roleplay Harness 0.2 Setup")]
[assembly: AssemblyVersion("0.2.0.0")]
// csc 直接编译，显式使用 .NET Framework 4.6.2 起的长路径处理；临时卸载进程沿用同一程序集。
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.6.2")]
class Setup {
    const string Name = "Roleplay Harness 0.2";
    const string RegistryPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\RoleplayHarness02";
    static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    static readonly string Program = Path.Combine(Local, "Programs", "RoleplayHarness02");
    static readonly string Data = Path.Combine(Local, "RoleplayHarness02");
    static readonly string DesktopLink = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Name + ".lnk");
    static readonly string Menu = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), Name);
    static readonly string Exe = Path.Combine(Program, "RoleplayHarness02.exe");
    static readonly string Stage = Program + ".stage";
    static readonly string Backup = Program + ".backup";
    static readonly string Journal = Program + ".transaction";
    static readonly string Commit = Program + ".committed";
    static readonly string Removing = Program + ".removing";
    static readonly string Removed = Program + ".removed";
    static readonly string Quarantine = Program + ".quarantine";
    static bool Quiet;
    static string Report;
    static bool ReportReserved;
    static bool Same(string a, string b) { return String.Equals(Path.GetFullPath(a).TrimEnd('\\'), Path.GetFullPath(b).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase); }
    static bool PlainEntry(string path, bool directory) {
        FileAttributes attributes;
        try { attributes = File.GetAttributes(path); }
        catch (FileNotFoundException) { return false; }
        catch (DirectoryNotFoundException) { return false; }
        if ((attributes & FileAttributes.ReparsePoint) != 0 || ((attributes & FileAttributes.Directory) != 0) != directory)
            throw new IOException("拒绝链接或路径类型不符：" + path);
        return true;
    }
    static void PlainTree(string directory) {
        for (string p = Path.GetFullPath(directory); p != null; p = Path.GetDirectoryName(p)) PlainEntry(p, true);
    }
    static void ReserveReport() {
        if (Report == null || ReportReserved) return;
        if (!Path.IsPathRooted(Report) || !Report.StartsWith("E:\\", StringComparison.OrdinalIgnoreCase)) throw new IOException("验收记录须在 E 盘");
        PlainTree(Path.GetDirectoryName(Report));
        using (var writer = new StreamWriter(new FileStream(Report, FileMode.CreateNew), Encoding.UTF8))
            writer.WriteLine("status=pending");
        ReportReserved = true;
    }
    static void Record(string operation, bool retained) {
        if (Report == null) return;
        try { using (var writer = new StreamWriter(new FileStream(Report, FileMode.Append), Encoding.UTF8)) {
            writer.WriteLine("operation=" + operation); writer.WriteLine("program=" + Program); writer.WriteLine("data=" + Data);
            writer.WriteLine("dataRetained=" + retained); writer.WriteLine("time=" + DateTime.UtcNow.ToString("o"));
        } } catch (Exception error) {
            Environment.ExitCode = 2;
            if (Quiet) Console.Error.WriteLine("程序操作已成功，验收记录未交付：" + error.Message);
            else MessageBox.Show("程序操作已成功，验收记录未交付：" + error.Message, Name, MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }
    static void RecordFailure(Exception error) {
        if (!ReportReserved) return;
        try { File.AppendAllText(Report, "failed=" + error.ToString() + Environment.NewLine, Encoding.UTF8); }
        catch { /* Keep the original installation error. */ }
    }
    // 重解析点由 PlainEntry 拒绝；硬链接必须在已打开的句柄上另查。
    [StructLayout(LayoutKind.Sequential)]
    struct FileStandardInfo {
        public long AllocationSize, EndOfFile;
        public uint NumberOfLinks;
        public byte DeletePending, Directory;
    }
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetFileInformationByHandleEx(Microsoft.Win32.SafeHandles.SafeFileHandle handle,
        int infoClass, out FileStandardInfo info, int size);
    static void RequireSingleFile(FileStream stream) {
        const int standardInfo = 1;
        FileStandardInfo info;
        if (!GetFileInformationByHandleEx(stream.SafeFileHandle, standardInfo, out info, Marshal.SizeOf(typeof(FileStandardInfo))) ||
            info.NumberOfLinks != 1 || info.DeletePending != 0 || info.Directory != 0)
            throw new IOException("无法确认本机资料锁为独立文件，保留原状。");
    }
    static FileStream Admission() {
        PlainTree(Data);
        if (!PlainEntry(Data, true)) return null;
        string file = Path.Combine(Data, ".desktop02-admission.sqlite");
        PlainEntry(file, false);
        var stream = File.Open(file, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        try {
            RequireSingleFile(stream);
            if (stream.Length != 0) throw new IOException("本机资料锁文件含未知内容，保留原状。");
            return stream;
        } catch { stream.Dispose(); throw; }
    }
    static bool ConfirmedExited(string file) {
        // 只接受宿主与离线维护写出的完整 JSON.stringify 记录。时间戳不授予接管权。
        const string uuid = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
        const string identity = @",""(?:owner|transfer)"":""" + uuid + @"""";
        const string record = @"\A\{""pid"":([1-9][0-9]{0,9})" +
            @"(?:,""startedAt"":([1-9][0-9]{0,15})(?:" + identity + @")?)?\}\z";
        using (var stream = File.Open(file, FileMode.Open, FileAccess.Read, FileShare.Read)) {
            RequireSingleFile(stream);
            if (stream.Length > 128) return false; // 最长合法记录也不足 100 字节。
            string text;
            using (var reader = new StreamReader(stream, new UTF8Encoding(false, true), false, 128, true))
                text = reader.ReadToEnd();
            Match match = Regex.Match(text, record);
            int pid;
            if (!match.Success || !Int32.TryParse(match.Groups[1].Value, out pid)) return false;
            if (match.Groups[2].Success && Int64.Parse(match.Groups[2].Value) > 8640000000000000L) return false;
            // 已被复用的 PID 仍视为占用；仅系统明确查无该进程才允许继续。
            try { using (Process.GetProcessById(pid)) return false; }
            catch (ArgumentException) { return true; }
        }
    }
    static void NotRunning() {
        string file = Path.Combine(Data, ".desktop02-lock");
        if (PlainEntry(file, false) && !ConfirmedExited(file)) throw new IOException("0.2 宿主仍在运行或无法核实退出状态，请先正常退出程序。");
        foreach (var p in Process.GetProcessesByName("RoleplayHarness02")) {
            using (p) if (Same(p.MainModule.FileName, Exe)) throw new IOException("请先退出 Roleplay Harness 0.2。");
        }
    }
    static void Link(string file, string target, string arguments) {
        var shellType = Type.GetTypeFromProgID("WScript.Shell");
        object shell = Activator.CreateInstance(shellType);
        object link = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { file });
        var type = link.GetType();
        type.InvokeMember("TargetPath", BindingFlags.SetProperty, null, link, new object[] { target });
        type.InvokeMember("Arguments", BindingFlags.SetProperty, null, link, new object[] { arguments });
        type.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, link, new object[] { Program });
        type.InvokeMember("IconLocation", BindingFlags.SetProperty, null, link, new object[] { Exe + ",0" });
        type.InvokeMember("Save", BindingFlags.InvokeMethod, null, link, null);
        System.Runtime.InteropServices.Marshal.FinalReleaseComObject(link);
        System.Runtime.InteropServices.Marshal.FinalReleaseComObject(shell);
    }
    static void RemoveLink(string file, string target) {
        ValidateLink(file, target);
        if (PlainEntry(file, false)) File.Delete(file);
    }
    static Mutex InstallationLock() {
        bool created;
        var mutex = new Mutex(false, @"Local\RoleplayHarness02-Installation", out created);
        try {
            if (!mutex.WaitOne(0)) throw new IOException("另一个安装或卸载操作正在进行");
            return mutex;
        } catch (AbandonedMutexException) { return mutex; }
        catch { mutex.Dispose(); throw; }
    }
    static void ValidateLink(string file, string target) {
        // 用户可自行删除快捷方式；仍存在的链接必须逐一证明属于本程序。
        PlainTree(Path.GetDirectoryName(file));
        if (!PlainEntry(file, false)) return;
        var shellType = Type.GetTypeFromProgID("WScript.Shell");
        object shell = Activator.CreateInstance(shellType);
        object link = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { file });
        string actual;
        try { actual = (string)link.GetType().InvokeMember("TargetPath", BindingFlags.GetProperty, null, link, null); }
        finally {
            System.Runtime.InteropServices.Marshal.FinalReleaseComObject(link);
            System.Runtime.InteropServices.Marshal.FinalReleaseComObject(shell);
        }
        if (!Same(actual, target)) throw new IOException("同名图标不属于本产品：" + file);
    }
    static void CheckLinks() {
        ValidateLink(DesktopLink, Exe);
        ValidateLink(Path.Combine(Menu, Name + ".lnk"), Exe);
        ValidateLink(Path.Combine(Menu, "卸载 " + Name + ".lnk"), Path.Combine(Program, "Uninstall.exe"));
    }
    static void WriteLinks() {
        CheckLinks();
        Directory.CreateDirectory(Menu);
        Link(DesktopLink, Exe, "");
        Link(Path.Combine(Menu, Name + ".lnk"), Exe, "");
        Link(Path.Combine(Menu, "卸载 " + Name + ".lnk"), Path.Combine(Program, "Uninstall.exe"), "");
    }
    static string[] LinkTargets() { return new[] { DesktopLink, Path.Combine(Menu, Name + ".lnk"), Path.Combine(Menu, "卸载 " + Name + ".lnk") }; }
    // 仅用于程序库存内部的绝对路径。不能要求玩家开启 Windows 全机长路径策略；
    // 注册、快捷方式和界面仍使用普通路径。条目必须先经 CheckedName 拒绝越界。
    static string PayloadPath(string path) {
        if (path.StartsWith(@"\\?\", StringComparison.Ordinal)) return path;
        return path.StartsWith(@"\\", StringComparison.Ordinal) ? @"\\?\UNC\" + path.Substring(2) : @"\\?\" + path;
    }
    static string CheckedName(string name, string root) {
        if (String.IsNullOrEmpty(name) || name.StartsWith("/") || name.Contains("\\") || name.Contains(":") ||
            name.Split('/').Any(p => p == "" || p.EndsWith(".") || p.EndsWith(" ") || p.Equals(".git", StringComparison.OrdinalIgnoreCase)))
            throw new IOException("程序库存路径无效：" + name);
        string target = Path.GetFullPath(Path.Combine(root, name.Replace('/', '\\')));
        if (!target.StartsWith(root + "\\", StringComparison.OrdinalIgnoreCase)) throw new IOException("程序库存越界");
        return target;
    }
    static void NoLinksInTree(string root) {
        if (!Directory.Exists(root)) return;
        PlainTree(root);
        foreach (string entry in Directory.GetFileSystemEntries(root)) {
            if (Path.GetFileName(entry).Equals(".git", StringComparison.OrdinalIgnoreCase)) throw new IOException("拒绝处理版本库：" + entry);
            if ((File.GetAttributes(entry) & FileAttributes.ReparsePoint) != 0) throw new IOException("程序目录含链接：" + entry);
            if (Directory.Exists(entry)) NoLinksInTree(entry);
        }
    }
    static void VerifyInventory(string root) {
        root = PayloadPath(root);
        NoLinksInTree(root);
        string list = Path.Combine(root, ".rph02-install-files.txt");
        if (!File.Exists(list)) throw new IOException("程序目录没有本产品库存：" + root);
        var names = File.ReadAllLines(list, Encoding.UTF8);
        var expected = new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (string name in names) {
            string target = CheckedName(name, root);
            if (!expected.Add(target) || !File.Exists(target)) throw new IOException("程序库存不完整或重复：" + name);
        }
        if (!expected.Contains(list) || !expected.Contains(Path.Combine(root, "RoleplayHarness02.exe")) ||
            !expected.Contains(Path.Combine(root, "Uninstall.exe")) || !expected.Contains(Path.Combine(root, "release-02.json")))
            throw new IOException("程序库存缺少产品身份文件");
        var actual = Directory.GetFiles(root, "*", SearchOption.AllDirectories);
        if (actual.Length != expected.Count || actual.Any(file => !expected.Contains(file)))
            throw new IOException("程序目录含未登记文件，拒绝覆盖：" + root);
    }
    static void RemoveInventory(string root, string[] names) {
        root = PayloadPath(root);
        if (!Directory.Exists(root)) return;
        NoLinksInTree(root);
        var expected = new System.Collections.Generic.HashSet<string>(names.Select(name => CheckedName(name, root)), StringComparer.OrdinalIgnoreCase);
        var actual = Directory.GetFiles(root, "*", SearchOption.AllDirectories);
        if (actual.Any(file => !expected.Contains(file))) throw new IOException("事务目录含未知文件，保留：" + root);
        foreach (string file in actual) File.Delete(file);
        foreach (string directory in Directory.GetDirectories(root, "*", SearchOption.AllDirectories).OrderByDescending(p => p.Length))
            Directory.Delete(directory, false);
        Directory.Delete(root, false);
    }
    static string RegisteredVersion() {
        using (var key = Registry.CurrentUser.OpenSubKey(RegistryPath)) {
            if (key == null) return null;
            if (!Same(Convert.ToString(key.GetValue("InstallLocation", "")), Program) ||
                Convert.ToString(key.GetValue("DisplayName", "")) != Name ||
                Convert.ToString(key.GetValue("Publisher", "")) != "Roleplay Harness" ||
                Convert.ToString(key.GetValue("UninstallString", "")) != "\"" + Path.Combine(Program, "Uninstall.exe") + "\"")
                throw new IOException("旧安装登记不属于本产品");
            return Convert.ToString(key.GetValue("DisplayVersion", "0.2.0"));
        }
    }
    static string OldVersion() {
        string version = RegisteredVersion();
        CheckLinks();
        if (version != null) VerifyInventory(Program);
        else {
            if (Directory.Exists(Program) && Directory.EnumerateFileSystemEntries(Program).Any())
                throw new IOException("目标目录未登记，拒绝覆盖");
            if (LinkTargets().Any(File.Exists)) throw new IOException("同名图标已存在，无法证明归属");
        }
        return version;
    }
    static void WriteRegistry(string version) {
        using (var key = Registry.CurrentUser.CreateSubKey(RegistryPath)) {
            key.SetValue("DisplayName", Name); key.SetValue("DisplayVersion", version); key.SetValue("Publisher", "Roleplay Harness");
            key.SetValue("InstallLocation", Program); key.SetValue("DisplayIcon", Exe);
            key.SetValue("UninstallString", "\"" + Path.Combine(Program, "Uninstall.exe") + "\"");
            key.SetValue("QuietUninstallString", "\"" + Path.Combine(Program, "Uninstall.exe") + "\" /quiet");
            key.SetValue("NoModify", 1, RegistryValueKind.DWord); key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        }
    }
    static void Publish(string destination, Action<StreamWriter> write) {
        // 全新 Windows 账户不一定已有 LocalAppData\Programs，日志要先于暂存目录落盘。
        string parent = Path.GetDirectoryName(destination);
        PlainTree(parent);
        Directory.CreateDirectory(parent);
        string temp = destination + "." + Guid.NewGuid().ToString("N") + ".tmp";
        using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
        using (var writer = new StreamWriter(stream, Encoding.UTF8)) {
            write(writer);
            writer.Flush(); stream.Flush(true);
        }
        File.Move(temp, destination);
    }
    static void SaveTransaction(bool old, string version, string[] incoming) {
        Publish(Journal, writer => {
            writer.WriteLine(old ? "upgrade" : "first");
            writer.WriteLine(Convert.ToBase64String(Encoding.UTF8.GetBytes(version ?? "")));
            if (old) foreach (string name in File.ReadAllLines(Path.Combine(Program, ".rph02-install-files.txt"), Encoding.UTF8))
                writer.WriteLine(Convert.ToBase64String(Encoding.UTF8.GetBytes(name)));
            writer.WriteLine("incoming");
            foreach (string name in incoming) writer.WriteLine(Convert.ToBase64String(Encoding.UTF8.GetBytes(name)));
            writer.WriteLine("ready");
        });
    }
    static void VerifyRemovalTree(string root, string[] names, bool complete) {
        root = PayloadPath(root);
        var paths = new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var folders = new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (string name in names) {
            string file = CheckedName(name, root);
            if (!paths.Add(file)) throw new IOException("卸载记录有重复项目");
            for (string p = Path.GetDirectoryName(file); !String.Equals(p, root, StringComparison.OrdinalIgnoreCase); p = Path.GetDirectoryName(p)) {
                if (p == null) throw new IOException("卸载目录越界");
                if (!folders.Add(p)) break;
            }
        }
        foreach (string name in new[] { ".rph02-install-files.txt", "RoleplayHarness02.exe", "Uninstall.exe", "release-02.json" })
            if (!paths.Contains(Path.Combine(root, name))) throw new IOException("卸载记录缺少产品身份文件");
        if (complete) VerifyInventory(root);
        else NoLinksInTree(root);
        if (!Directory.Exists(root)) return;
        if (Directory.GetDirectories(root, "*", SearchOption.AllDirectories).Any(dir => !folders.Contains(dir)))
            throw new IOException("程序目录含未登记目录，保留：" + root);
        string list = Path.Combine(root, ".rph02-install-files.txt");
        if (File.Exists(list) && !names.SequenceEqual(File.ReadAllLines(list, Encoding.UTF8)))
            throw new IOException("卸载记录与程序库存不一致");
    }
    static void RecoverRemoval() {
        bool pending = PlainEntry(Removing, false), done = PlainEntry(Removed, false);
        bool moved = PlainEntry(Quarantine, true);
        if (!pending && !done) {
            if (moved) throw new IOException("缺少卸载记录，保留隔离目录：" + Quarantine);
            return;
        }
        // 提交前恰有一份完整程序；提交后只能剩隔离目录或已清空。
        bool installed = PlainEntry(Program, true);
        if ((pending && done) || File.Exists(Journal) || File.Exists(Commit) || Directory.Exists(Backup) || Directory.Exists(Stage) ||
            (pending ? moved == installed : installed))
            throw new IOException("安装与卸载现场不一致，请保留原目录");
        string record = done ? Removed : Removing;
        var lines = File.ReadAllLines(record, Encoding.UTF8);
        if (lines.Length < 8 || lines[0] != "remove" || lines.Last() != "ready" || lines[2].Length != LinkTargets().Length ||
            lines[2].Any(c => c != '0' && c != '1')) throw new IOException("卸载记录损坏，保留现场：" + record);
        string version = Encoding.UTF8.GetString(Convert.FromBase64String(lines[1]));
        var names = lines.Skip(3).Take(lines.Length - 4).ToArray();
        if (done) {
            CheckLinks();
            if (RegisteredVersion() != null || LinkTargets().Any(file => PlainEntry(file, false)))
                throw new IOException("卸载登记或入口仍存在，保留隔离目录");
            VerifyRemovalTree(Quarantine, names, false);
            RemoveInventory(Quarantine, names);
        } else {
            VerifyRemovalTree(moved ? Quarantine : Program, names, true);
            CheckLinks();
            string registered = RegisteredVersion();
            if (registered != null && registered != version) throw new IOException("卸载期间安装登记已改变");
            if (moved) Directory.Move(Quarantine, Program);
            var links = LinkTargets();
            for (int i = 0; i < links.Length; ++i) {
                if (lines[2][i] != '1' || File.Exists(links[i])) continue;
                Directory.CreateDirectory(Path.GetDirectoryName(links[i]));
                Link(links[i], i == 2 ? Path.Combine(Program, "Uninstall.exe") : Exe, "");
            }
            if (registered == null) WriteRegistry(version);
        }
        File.Delete(record);
    }
    static void Recover() {
        PlainTree(Program); PlainTree(Stage); PlainTree(Backup);
        PlainEntry(Journal, false); PlainEntry(Commit, false);
        RecoverRemoval();
        if (!File.Exists(Journal)) {
            if (Directory.Exists(Stage) || Directory.Exists(Backup)) throw new IOException("发现没有事务记录的程序目录，保留现场：" + Stage + "；" + Backup);
            if (File.Exists(Commit)) File.Delete(Commit);
            return;
        }
        var lines = File.ReadAllLines(Journal, Encoding.UTF8);
        int split = Array.IndexOf(lines, "incoming");
        if (split < 2 || lines.Last() != "ready" || (lines[0] != "upgrade" && lines[0] != "first") || lines[0] == "first" && split != 2)
            throw new IOException("安装事务记录损坏，保留现场：" + Journal);
        bool old = lines[0] == "upgrade";
        string version = Encoding.UTF8.GetString(Convert.FromBase64String(lines[1]));
        string[] oldNames = lines.Skip(2).Take(split - 2).Select(line => Encoding.UTF8.GetString(Convert.FromBase64String(line))).ToArray();
        string[] incoming = lines.Skip(split + 1).Take(lines.Length - split - 2).Select(line => Encoding.UTF8.GetString(Convert.FromBase64String(line))).ToArray();
        if (!incoming.Contains(".rph02-install-files.txt") || !incoming.Contains("RoleplayHarness02.exe"))
            throw new IOException("新程序事务库存损坏，保留现场：" + Journal);
        if (old && (!oldNames.Contains(".rph02-install-files.txt") || oldNames.Length != new System.Collections.Generic.HashSet<string>(oldNames, StringComparer.OrdinalIgnoreCase).Count))
            throw new IOException("旧程序事务库存损坏，保留现场：" + Journal);
        // 中断后，原来核过的图标或登记可能已归其他程序。先核归属，再移除任一份库存。
        CheckLinks();
        RegisteredVersion();
        if (File.Exists(Commit)) {
            VerifyInventory(Program);
            RemoveInventory(Backup, oldNames);
            RemoveInventory(Stage, incoming);
        } else {
            if (old) {
                if (Directory.Exists(Backup)) {
                    VerifyInventory(Backup);
                    RemoveInventory(Program, incoming);
                    Directory.Move(Backup, Program);
                } else VerifyInventory(Program);
                WriteLinks(); WriteRegistry(version);
            } else {
                RemoveInventory(Program, incoming);
                foreach (string file in LinkTargets())
                    RemoveLink(file, file == LinkTargets()[2] ? Path.Combine(Program, "Uninstall.exe") : Exe);
                if (RegisteredVersion() != null) Registry.CurrentUser.DeleteSubKeyTree(RegistryPath, false);
            }
            RemoveInventory(Stage, incoming);
        }
        File.Delete(Journal);
        if (File.Exists(Commit)) File.Delete(Commit);
    }
    static void ExtractPayload(string version, ref bool newTransaction) {
        var names = new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase);
        using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip")) {
            if (stream == null) throw new IOException("安装器缺少程序库存");
            using (var zip = new ZipArchive(stream, ZipArchiveMode.Read)) {
                foreach (var item in zip.Entries) {
                    if (item.FullName.EndsWith("/")) { CheckedName(item.FullName.TrimEnd('/'), Stage); continue; }
                    CheckedName(item.FullName, Stage);
                    if (item.FullName.Equals(".rph02-install-files.txt", StringComparison.OrdinalIgnoreCase) ||
                        !names.Add(item.FullName) || item.Length > 512L * 1024 * 1024) throw new IOException("程序库存重复或过大：" + item.FullName);
                }
                names.Add(".rph02-install-files.txt");
                if (!names.Contains("RoleplayHarness02.exe") || !names.Contains("Uninstall.exe") || !names.Contains("release-02.json"))
                    throw new IOException("程序库存缺少产品身份文件");
                SaveTransaction(version != null, version, names.ToArray());
                newTransaction = true;
                Directory.CreateDirectory(Stage);
                foreach (var item in zip.Entries) {
                    if (item.FullName.EndsWith("/")) continue;
                    string target = PayloadPath(CheckedName(item.FullName, Stage));
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    using (var source = item.Open()) using (var output = new FileStream(target, FileMode.CreateNew)) source.CopyTo(output);
                }
            }
        }
        File.WriteAllLines(Path.Combine(Stage, ".rph02-install-files.txt"), names.ToArray(), Encoding.UTF8);
        VerifyInventory(Stage);
    }
    static void ChangeProgram(Action change, bool removeData) {
        ReserveReport();
        using (var gate = InstallationLock()) {
            try {
                using (var admission = Admission()) {
                    NotRunning(); Recover(); change();
                }
                if (removeData && Directory.Exists(Data)) Microsoft.VisualBasic.FileIO.FileSystem.DeleteDirectory(Data,
                    Microsoft.VisualBasic.FileIO.UIOption.OnlyErrorDialogs, Microsoft.VisualBasic.FileIO.RecycleOption.SendToRecycleBin);
            } finally { gate.ReleaseMutex(); }
        }
    }
    static void Install() {
        ChangeProgram(delegate {
            bool newTransaction = false, committed = false;
            try {
                string version = OldVersion();
                if (Directory.Exists(Program) && version == null && Directory.EnumerateFileSystemEntries(Program).Any())
                    throw new IOException("目标目录不为空");
                ExtractPayload(version, ref newTransaction);
                if (version != null) Directory.Move(Program, Backup);
                else if (Directory.Exists(Program)) Directory.Delete(Program, false);
                Directory.Move(Stage, Program);
                WriteLinks();
                WriteRegistry("0.2.0");
                using (var marker = new FileStream(Commit, FileMode.CreateNew)) marker.Flush(true);
                committed = true;
                Recover();
            } catch (Exception error) {
                if (committed) {
                    Environment.ExitCode = 2;
                    if (Quiet) Console.Error.WriteLine("安装已成功；旧程序目录清理待下次启动继续：" + Backup);
                    else MessageBox.Show("安装已成功；旧程序目录清理待下次启动继续：" + Backup, Name, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                } else {
                    if (newTransaction && File.Exists(Journal) && !File.Exists(Commit)) {
                        try { Recover(); }
                        catch (Exception recovery) { throw new IOException("安装失败且旧版自动恢复未完成。保留程序与事务目录：" + Program + "；" + Backup + "；" + Journal, new AggregateException(error, recovery)); }
                    }
                    throw;
                }
            }
        }, false);
        Record("installed", Directory.Exists(Data));
    }
    static void Uninstall(bool removeData) {
        ChangeProgram(delegate {
            string version = RegisteredVersion();
            if (version == null) throw new IOException("卸载登记与目标不一致");
            CheckLinks();
            PlainEntry(Path.Combine(Program, ".rph02-install-files.txt"), false);
            var names = File.ReadAllLines(Path.Combine(Program, ".rph02-install-files.txt"), Encoding.UTF8);
            VerifyRemovalTree(Program, names, true);
            var links = LinkTargets();
            string present = String.Concat(links.Select(file => File.Exists(file) ? "1" : "0"));
            foreach (string file in names.Select(name => PayloadPath(CheckedName(name, Program))).Concat(links.Where(File.Exists))) {
                if ((File.GetAttributes(file) & FileAttributes.ReadOnly) != 0) throw new IOException("请先解除文件只读状态：" + file);
                using (File.Open(file, FileMode.Open, FileAccess.Read, FileShare.None)) { }
            }
            Publish(Removing, writer => {
                writer.WriteLine("remove");
                writer.WriteLine(Convert.ToBase64String(Encoding.UTF8.GetBytes(version)));
                writer.WriteLine(present);
                foreach (string name in names) writer.WriteLine(name);
                writer.WriteLine("ready");
            });
            try {
                // 目标还在原址时验证快捷方式，避免 Windows 跟踪移动后的目标。
                for (int i = 0; i < links.Length; ++i)
                    if (present[i] == '1') RemoveLink(links[i], i == 2 ? Path.Combine(Program, "Uninstall.exe") : Exe);
                Directory.Move(Program, Quarantine);
                VerifyRemovalTree(Quarantine, names, true);
                if (RegisteredVersion() != version) throw new IOException("卸载期间安装登记已改变");
                if (links.Any(file => PlainEntry(file, false))) throw new IOException("卸载期间快捷方式已改变");
                Registry.CurrentUser.DeleteSubKeyTree(RegistryPath, true);
                if (RegisteredVersion() != null) throw new IOException("卸载登记未移除");
                File.Move(Removing, Removed);
            } catch (Exception error) {
                try { RecoverRemoval(); }
                catch (Exception recovery) { throw new IOException("卸载未生效，恢复未完成，请保留现场并重跑安装器：" + Removing, new AggregateException(error, recovery)); }
                throw;
            }
            try {
                RecoverRemoval();
                if (Directory.Exists(Menu) && !Directory.EnumerateFileSystemEntries(Menu).Any()) Directory.Delete(Menu, false);
            } catch (Exception error) {
                throw new IOException("程序卸载已生效，资料保留。请解除文件占用后重新运行安装器清理：" + Quarantine, error);
            }
        }, removeData);
        Record("uninstalled", Directory.Exists(Data));
    }
    static void Wizard(bool uninstall) {
        using (var form = new Form()) {
            form.Text = uninstall ? "卸载 " + Name : "安装 " + Name; form.ClientSize = new System.Drawing.Size(530, 270);
            form.FormBorderStyle = FormBorderStyle.FixedDialog; form.MaximizeBox = false; form.StartPosition = FormStartPosition.CenterScreen;
            var heading = new Label { Text = uninstall ? "卸载程序，存档由你决定" : "装一次，以后从桌面打开", Left = 24, Top = 24, Width = 480, Height = 30, Font = new System.Drawing.Font("Microsoft YaHei UI", 15) };
            var details = new Label { Text = "程序：" + Program + "\n\n存档：" + Data + "\n\n" + (uninstall ? "默认保留本机存档。" : "无需管理员。安装后添加桌面和开始菜单图标。"), Left = 24, Top = 75, Width = 480, Height = 118 };
            var delete = new CheckBox { Text = "是否同时删除本机存档（移入回收站）", Left = 24, Top = 191, Width = 360, Checked = false, Visible = uninstall };
            var button = new Button { Text = uninstall ? "卸载" : "安装", Left = 401, Top = 220, Width = 104, Height = 32 };
            button.Click += delegate {
                button.Enabled = false;
                try { if (uninstall) Uninstall(delete.Checked); else Install();
                    MessageBox.Show(form, uninstall ? "程序已卸载。" + (delete.Checked ? "存档已移入回收站。" : "本机存档已保留。") : "安装完成。请从桌面打开 Roleplay Harness 0.2。", Name); form.Close(); }
                catch (Exception error) { RecordFailure(error); MessageBox.Show(form, error.Message, "操作未完成", MessageBoxButtons.OK, MessageBoxIcon.Error); button.Enabled = true; Environment.ExitCode = 1; }
            };
            form.Controls.AddRange(new Control[] { heading, details, delete, button }); Application.Run(form);
        }
    }
    [STAThread] static int Main(string[] args) {
        Application.EnableVisualStyles(); Quiet = args.Contains("/quiet");
        Report = args.FirstOrDefault(a => a.StartsWith("/report=")); if (Report != null) Report = Report.Substring(8);
        try {
#if UNINSTALLER
            if (!args.Contains("/helper")) {
                if (!Same(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location), Program)) throw new IOException("请使用本机已安装的卸载程序");
                string helper = Path.Combine(Path.GetTempPath(), "RPH02-Uninstall-" + Guid.NewGuid().ToString("N") + ".exe");
                File.Copy(Assembly.GetExecutingAssembly().Location, helper, false);
                var start = new ProcessStartInfo(helper, "/helper /parent=" + Process.GetCurrentProcess().Id + (Quiet ? " /quiet" : "") + (Report == null ? "" : " \"/report=" + Report + "\""));
                start.UseShellExecute = false; start.CreateNoWindow = true; start.WorkingDirectory = Path.GetDirectoryName(helper);
                Process.Start(start); return 0;
            }
            string parent = args.First(a => a.StartsWith("/parent="));
            try { using (var process = Process.GetProcessById(Int32.Parse(parent.Substring(8)))) if (!process.WaitForExit(20000)) throw new IOException("原卸载入口尚未退出"); }
            catch (ArgumentException) { }
            if (Quiet) Uninstall(false); else Wizard(true);
#else
            if (Quiet) Install(); else Wizard(false);
#endif
            return Environment.ExitCode;
        } catch (Exception error) {
            RecordFailure(error);
            if (!Quiet) MessageBox.Show(error.Message, "操作未完成", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
