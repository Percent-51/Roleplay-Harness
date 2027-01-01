"""真实 Android WebView + 系统文件选择器验收；保留六阶段日志，不截图。"""
import argparse
import json
from pathlib import Path
import queue
import re
import subprocess
import threading
import time
from urllib.request import urlopen
import uuid
import xml.etree.ElementTree as ET
import zipfile

import websocket

PACKAGE = 'io.github.rph.androidsinglecard'
TAG = 'RPHSingleCard'


class Cdp:
    def __init__(self, url):
        self.socket = websocket.create_connection(url, timeout=30, suppress_origin=True)
        self.sequence = 0

    def evaluate(self, expression):
        self.sequence += 1
        self.socket.send(json.dumps({'id': self.sequence, 'method': 'Runtime.evaluate', 'params': {
            'expression': expression, 'returnByValue': True, 'awaitPromise': True, 'userGesture': True}}))
        while True:
            result = json.loads(self.socket.recv())
            if result.get('id') != self.sequence:
                continue
            if result.get('error') or result.get('result', {}).get('exceptionDetails'):
                raise RuntimeError(json.dumps(result, ensure_ascii=False))
            return result.get('result', {}).get('result', {}).get('value')

    def close(self):
        self.socket.close()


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
    stage = '安装'
    journal = []
    collector = None
    cdp = None
    forward_port = None
    lines = queue.Queue()
    # ColorOS 网格截断长文件名；短且独立的验收文件名可完整核对。
    device_card = '/sdcard/Download/rph-' + uuid.uuid4().hex[:8] + '.json'

    def command(name, *arguments):
        result = subprocess.run([*adb, *arguments], capture_output=True, encoding='utf-8', errors='replace')
        (args.logs / name).write_text(result.stdout + result.stderr, encoding='utf-8')
        if result.returncode:
            raise subprocess.CalledProcessError(result.returncode, result.args, result.stdout + result.stderr)
        return result.stdout

    def record(name, value):
        journal.append({'stage': name, 'value': value})
        (args.logs / f'{len(journal):02d}-{name}.json').write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf-8')
        print(name + ': ' + json.dumps(value, ensure_ascii=False), flush=True)

    def wait_line(marker):
        deadline = time.monotonic() + 60
        while True:
            try:
                line = lines.get(timeout=max(0.01, deadline - time.monotonic()))
            except queue.Empty as error:
                raise RuntimeError('60 秒内没有阶段标记：' + marker) from error
            if line is None:
                raise RuntimeError('logcat 在阶段完成前结束')
            if marker != 'APP_START appPid=' and ('START_ERROR' in line or 'NODE_EXIT' in line):
                raise RuntimeError(line)
            if marker in line:
                return line

    def collect():
        nonlocal collector
        collector = subprocess.Popen([*adb, 'logcat', '-v', 'threadtime', '-T', '1', '-s', TAG],
                                     stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding='utf-8', errors='replace')
        def consume():
            for line in collector.stdout:
                lines.put(line)
            lines.put(None)
        threading.Thread(target=consume, daemon=True).start()

    def connect_page():
        nonlocal forward_port
        wait_line('APP_START appPid=')
        ready = wait_line('READY http://127.0.0.1:')
        app_pid = command('app-pid-' + str(len(journal)) + '.txt', 'shell', 'pidof', PACKAGE).strip()
        forward_port = command('forward-' + str(len(journal)) + '.txt', 'forward', 'tcp:0',
                               'localabstract:webview_devtools_remote_' + app_pid).strip()
        rendered = wait_line('WEB PAGE_STATE ')
        with urlopen('http://127.0.0.1:' + forward_port + '/json/list', timeout=30) as response:
            tabs = json.load(response)
        tab = next(row for row in tabs if row.get('type') == 'page' and row.get('url', '').startswith('http://127.0.0.1:'))
        return Cdp(tab['webSocketDebuggerUrl']), app_pid, ready, rendered

    def ui(name):
        device_xml = '/data/local/tmp/rph-single-card-picker.xml'
        command(name + '-dump.txt', 'shell', 'uiautomator', 'dump', device_xml)
        text = command(name + '.xml', 'shell', 'cat', device_xml)
        tree = ET.fromstring(text)
        return tree

    def wait_file_node(filename):
        # 目标 SDK/JDK 已存在；独立测试 jar 不改变 APK 或应用数据。
        tools_root = args.adb.parent.parent
        sdk = tools_root / 'android-sdk'
        jdk = tools_root / 'jdk/jdk-17.0.21.1+2'
        platform = sdk / 'platforms/android-34'
        classes = args.logs / 'picker-test-classes'; classes.mkdir()
        dex = args.logs / 'picker-test-dex'; dex.mkdir()
        classpath = ';'.join(str(path) for path in [platform / 'android.jar', platform / 'uiautomator.jar',
                            platform / 'optional/android.test.base.jar', platform / 'optional/android.test.runner.jar'])
        commands = [
            [jdk / 'bin/javac.exe', '-encoding', 'UTF-8', '-source', '8', '-target', '8',
             '-bootclasspath', platform / 'android.jar', '-classpath', classpath, '-d', classes,
             Path(__file__).parent / 'device-tests/WaitForFile.java'],
            [jdk / 'bin/java.exe', '-cp', sdk / 'build-tools/34.0.0/lib/d8.jar', 'com.android.tools.r8.D8',
             '--min-api', '29', '--lib', platform / 'android.jar', '--output', dex]
        ]
        for index, invocation in enumerate(commands):
            if index == 1:
                invocation += list(classes.rglob('*.class'))
            result = subprocess.run([str(value) for value in invocation], capture_output=True, encoding='utf-8', errors='replace')
            (args.logs / f'picker-test-build-{index}.txt').write_text(result.stdout + result.stderr, encoding='utf-8')
            if result.returncode:
                raise RuntimeError('文件节点等待器编译失败：' + result.stderr)
        jar = args.logs / 'picker-wait.jar'
        with zipfile.ZipFile(jar, 'w') as archive:
            archive.write(dex / 'classes.dex', 'classes.dex')
        remote = '/data/local/tmp/rph-single-card-picker-wait.jar'
        command('picker-test-push.txt', 'push', str(jar), remote)
        # Android 16 的 legacy runner 未将其 RepetitiveTest 所在 base jar 加入 CLASSPATH。
        result = command('picker-test-wait.txt', 'shell', 'uiautomator', 'runtest', remote,
                         '/system/framework/android.test.base.jar',
                         '-c', 'io.github.rph.androidsinglecard.tests.WaitForFile', '-e', 'filename', filename)
        if 'FILE_NODE_READY' not in result or 'FAILURES' in result:
            raise RuntimeError('系统文件节点等待失败，见 picker-test-wait.txt')

    def tap(node):
        left, top, right, bottom = map(int, re.findall(r'\d+', node.attrib['bounds']))
        command('picker-tap-' + str(len(journal)) + '.txt', 'shell', 'input', 'tap', str((left + right) // 2), str((top + bottom) // 2))

    def select_file():
        filename = Path(device_card).name
        tree = ui('picker-initial')
        file_node = next((node for node in tree.iter('node') if ''.join(node.get('text', '').split()) == filename), None)
        files_tab = next((node for node in tree.iter('node') if node.get('text') == '文件' and node.get('clickable') == 'true'), None)
        if file_node is None and files_tab is not None:
            # RMX3888 的 ACTION_OPEN_DOCUMENT 实际由 ColorOS“最近/文件”页承接。
            tap(files_tab)
            tree = ui('picker-files')
            download = next((node for node in tree.iter('node') if node.get('text') in ['Downloads', 'Download', '下载']), None)
            if download is not None:
                tap(download)
                wait_file_node(filename)
                tree = ui('picker-downloads')
            file_node = next((node for node in tree.iter('node') if ''.join(node.get('text', '').split()) == filename), None)
        if file_node is None:
            roots = next((node for node in tree.iter('node') if node.get('content-desc') in
                          ['Show roots', '显示根目录', '显示根', '显示位置', '导航至上级']), None)
            if roots is None:
                raise RuntimeError('系统选择器未显示文件或根目录按钮；见 picker-initial.xml')
            tap(roots)
            tree = ui('picker-roots')
            download = next((node for node in tree.iter('node') if node.get('text') in ['Downloads', '下载']), None)
            if download is None:
                raise RuntimeError('系统选择器没有 Downloads；见 picker-roots.xml')
            tap(download)
            tree = ui('picker-downloads')
            file_node = next((node for node in tree.iter('node') if ''.join(node.get('text', '').split()) == filename), None)
        if file_node is None:
            raise RuntimeError('Downloads 未列出本次卡文件；见 picker-downloads.xml')
        tap(file_node)
        wait_line('FILE_PICKER_RESULT uri=content:')
        selected = cdp.evaluate("new Promise(resolve => { const input=document.getElementById('card'); "
                                "if(input.files[0]) resolve(input.files[0].name); "
                                "else input.addEventListener('change',()=>resolve(input.files[0]?.name),{once:true}); })")
        if selected != filename:
            raise RuntimeError('WebView 未收到系统选择器原文件：' + str(selected))
        return selected

    def click(element, expected_step):
        cdp.evaluate("document.getElementById(" + json.dumps(element) + ").click()")
        event = wait_line('"step":"' + expected_step + '"')
        wait_line('WEB PAGE_STATE ')
        state = cdp.evaluate('window.singleCardState')
        record(expected_step, {'event': event.strip(), 'state': state})
        return state

    def signature(state):
        view = state['view']
        return {key: view[key] for key in ['workId', 'sessionId', 'branchId', 'revision', 'messages', 'stShellState']}

    try:
        devices = command('devices.txt', 'devices', '-l')
        if not re.search(r'^' + re.escape(args.serial) + r'\s+device\b', devices, re.M):
            raise RuntimeError('目标真机未连接或未授权：' + args.serial)
        if args.skip_install:
            installed = command('installed.txt', 'shell', 'pm', 'path', PACKAGE)
            if not installed.strip():
                raise RuntimeError('未安装单卡 APK')
        else:
            remote_apk = '/data/local/tmp/rph-single-card-' + uuid.uuid4().hex + '.apk'
            command('install-push.txt', 'push', str(args.apk), remote_apk)
            installed = command('install.txt', 'shell', 'pm', 'install', '-r', '-t', '-d', remote_apk)
            if 'Success' not in installed:
                raise RuntimeError('安装未确认成功')
        record('安装', installed.strip())
        command('card-push.txt', 'push', str(Path(__file__).parent / 'fixtures/dock.json'), device_card)
        command('initial-force-stop.txt', 'shell', 'am', 'force-stop', PACKAGE)
        collect()
        stage = '启动'
        # 前次失败可能留下系统选择器 Activity；只重建本验收应用的任务栈。
        command('open-am-start.txt', 'shell', 'am', 'start', '-W', '-n', PACKAGE + '/.SingleCardActivity',
                '--activity-clear-task')
        cdp, first_app, ready, rendered = connect_page()
        first = cdp.evaluate('window.singleCardState')
        record('页面启动', {'appPid': first_app, 'nodePid': first['nodePid'], 'ready': ready, 'rendered': rendered})
        if first['imported']:
            raise RuntimeError('已有导入卡；本驱动不清理或覆盖应用数据')
        stage = '导入'
        cdp.evaluate("document.getElementById('card').click()")
        wait_line('FILE_PICKER_OPEN')
        record('系统文件选择', select_file())
        imported = click('import', 'IMPORT')
        if imported['name'] != '船工':
            raise RuntimeError('导入卡名不一致')
        stage = '开局'
        opened = click('open', 'OPEN')
        if len(opened['view']['messages']) != 1 or '玩家，船还没有离岸' not in opened['view']['messages'][0]['text']:
            raise RuntimeError('原开场或用户宏未显示')
        stage = 'Mock发送及保存'
        cdp.evaluate("document.getElementById('text').value='我看看绳索。'")
        sent = click('send', 'MOCK_SEND')
        if len(sent['view']['messages']) != 3 or sent['modelCalls'] != 1:
            raise RuntimeError('Mock 一轮未提交')
        saved = click('save', 'SAVE')
        expected = signature(saved)
        disk = command('saved-native.json', 'shell', 'run-as', PACKAGE, 'cat',
                       'files/native/st-shell-sessions/' + saved['view']['sessionId'] + '.json')
        if json.loads(disk)['format'] != 'portable-game-session/v1':
            raise RuntimeError('未使用原 ST 存档格式')
        stage = '强停'
        cdp.close(); cdp = None
        command('force-stop.txt', 'shell', 'am', 'force-stop', PACKAGE)
        processes = command('stopped-pids.txt', 'shell', 'ps', '-A', '-o', 'PID,NAME')
        remaining = [line for line in processes.splitlines() if line.split() and
                     (line.split()[0] in [first_app, str(saved['nodePid'])] or line.split()[-1] == PACKAGE)]
        if remaining:
            raise RuntimeError('强停后旧应用或 Node 仍有 PID：' + str(remaining))
        record('强停', {'previousAppPid': first_app, 'previousNodePid': saved['nodePid'], 'remainingProcesses': remaining})
        command('forward-remove.txt', 'forward', '--remove', 'tcp:' + forward_port); forward_port = None
        stage = '冷启续玩'
        restart = command('resume-am-start.txt', 'shell', 'am', 'start', '-W', '-n', PACKAGE + '/.SingleCardActivity')
        cdp, second_app, ready, rendered = connect_page()
        restored = cdp.evaluate('window.singleCardState')
        if 'LaunchState: COLD' not in restart or first_app == second_app or saved['nodePid'] == restored['nodePid']:
            raise RuntimeError('未确认应用与 Node 都已冷启')
        if signature(restored) != expected or restored['modelCalls'] != 0:
            raise RuntimeError('冷启恢复身份、全部消息、变量或模型次数不一致')
        visible = cdp.evaluate("document.getElementById('messages').innerText")
        if '我看看绳索。' not in visible or '（Mock）' not in visible:
            raise RuntimeError('WebView 未显示保存前的玩家楼与 Mock 回复')
        record('冷启续玩', {'appPid': second_app, 'nodePid': restored['nodePid'], 'state': restored, 'visibleText': visible})
        result = {'outcome': 'passed', 'steps': journal, 'sameSession': True, 'coldModelCalls': 0}
    except Exception as error:
        result = {'outcome': 'failed', 'failedStage': stage, 'error': str(error), 'steps': journal}
        raise
    finally:
        if cdp:
            cdp.close()
        if collector:
            collector.terminate(); collector.wait()
            command('logcat.txt', 'logcat', '-d', '-v', 'threadtime', '-s', TAG)
        if forward_port:
            command('forward-final-remove.txt', 'forward', '--remove', 'tcp:' + forward_port)
        (args.logs / 'result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')


if __name__ == '__main__':
    main()
