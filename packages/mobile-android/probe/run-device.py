"""安装探针并保留 write → force-stop → read 的原始 adb/logcat 证据。"""
import argparse
from pathlib import Path
import queue
import re
import subprocess
import threading
import uuid

PACKAGE = 'io.github.rph.androidprobe'


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--adb', type=Path, required=True)
    parser.add_argument('--serial', required=True)
    parser.add_argument('--apk', type=Path, required=True)
    parser.add_argument('--logs', type=Path, required=True)
    parser.add_argument('--skip-install', action='store_true')
    args = parser.parse_args()
    args.logs.mkdir(parents=True, exist_ok=False)
    adb = [str(args.adb), '-s', args.serial]

    def command(name, *arguments):
        result = subprocess.run([*adb, *arguments], capture_output=True,
                                encoding='utf-8', errors='replace')
        raw = result.stdout + result.stderr
        (args.logs / name).write_text(raw, encoding='utf-8')
        print(raw, end='', flush=True)
        if result.returncode:
            raise subprocess.CalledProcessError(result.returncode, result.args, raw)
        return raw

    def probe(mode):
        collector = subprocess.Popen([*adb, 'logcat', '-v', 'threadtime', '-T', '1',
                                      '-s', 'RPHProbe'], stdout=subprocess.PIPE,
                                     stderr=subprocess.STDOUT, encoding='utf-8', errors='replace')
        lines = queue.Queue()

        def consume():
            for line in collector.stdout:
                lines.put(line)
            lines.put(None)

        threading.Thread(target=consume, daemon=True).start()
        try:
            command(f'{mode}-am-start.txt', 'shell', 'am', 'start', '-W', '-n',
                    PACKAGE + '/.ProbeActivity', '--es', 'mode', mode)
            while True:
                # 若应用崩溃而没有终止标记，60 秒后拉回原始日志，不重试或改运行方式。
                line = lines.get(timeout=60)
                if line is None:
                    raise RuntimeError('logcat 在 PROBE_DONE 前结束')
                if f'PROBE_DONE mode={mode}' in line:
                    break
        finally:
            collector.terminate()
            collector.wait()
            snapshot = command(f'{mode}-logcat-raw.txt', 'logcat', '-d', '-v', 'threadtime',
                               '-s', 'RPHProbe')
            app_pids = re.findall(r'APP_START mode=' + mode + r' appPid=(\d+)', snapshot)
            node_pids = re.findall(r'NODE_VERSION .*? pid=(\d+)', snapshot)
            for process_id in app_pids[-1:] + node_pids[-1:]:
                command(f'{mode}-crash-{process_id}.txt', 'logcat', '-b', 'crash', '-d',
                        '-v', 'threadtime', '--pid', process_id)
        stage_start = snapshot.rfind('APP_START mode=' + mode)
        if stage_start == -1:
            raise RuntimeError(f'{mode} 没有 APP_START，见原始日志')
        stage_start = snapshot.rfind('\n', 0, stage_start) + 1
        stage = snapshot[stage_start:]
        (args.logs / f'{mode}-logcat.txt').write_text(stage, encoding='utf-8')
        print(stage, end='', flush=True)
        if f'PROBE_DONE mode={mode} exit=0' not in stage:
            raise RuntimeError(f'{mode} 未正常退出，见原始日志和崩溃缓冲区')
        if 'BUILTINS node:sqlite=ok node:zlib.crc32=ok crc32=cbf43926' not in stage:
            raise RuntimeError(f'{mode} 未通过 builtin 调用')
        expected = (f'SQLITE_CLOSED mode={mode} readOnly={str(mode == "read").lower()}'
                    ' count=1 value=android-node-proof-20261130')
        if expected not in stage:
            raise RuntimeError(f'{mode} 未读回唯一目标记录')
        app_pid = re.search(r'APP_START mode=\w+ appPid=(\d+)', stage).group(1)
        node_pid = re.search(r'NODE_VERSION v24\.22\.3 platform=android arch=arm64 pid=(\d+)', stage)
        if node_pid is None:
            raise RuntimeError(f'{mode} 的版本、平台或架构不符合固定候选')
        return app_pid, node_pid.group(1)

    if args.skip_install:
        command('installed-package.txt', 'shell', 'pm', 'path', PACKAGE)
    else:
        staging = '/data/local/tmp/rph-probe-' + uuid.uuid4().hex + '.apk'
        command('push.txt', 'push', str(args.apk), staging)
        command('install.txt', 'shell', 'pm', 'install', '-r', '-t', staging)
    write_pids = probe('write')
    command('force-stop.txt', 'shell', 'am', 'force-stop', PACKAGE)
    read_pids = probe('read')
    if write_pids[0] == read_pids[0] or write_pids[1] == read_pids[1]:
        raise RuntimeError('应用或 Node PID 未变化，不能认定冷启')
    receipt = f'PASS write app/node={write_pids} read app/node={read_pids}\n'
    (args.logs / 'result.txt').write_text(receipt, encoding='utf-8')
    print(receipt, end='')


if __name__ == '__main__':
    main()
