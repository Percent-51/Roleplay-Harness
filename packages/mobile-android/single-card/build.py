"""单卡接线调用已验证的探针构建器；不改 Node 原生库存或启动路线。"""
import argparse
from pathlib import Path
import subprocess
import sys


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--jni-dir', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--node', type=Path, required=True)
    parser.add_argument('--debug-keystore', type=Path)
    args = parser.parse_args()
    app = Path(__file__).resolve().parent
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    payload = out / 'payload'
    with (out / 'build-log.txt').open('x', encoding='utf-8') as log:
        def run(command):
            subprocess.run([str(value) for value in command], stdout=log, stderr=subprocess.STDOUT, check=True)
        run([args.node, app / 'stage.mjs', payload])
        command = [sys.executable, app.parent / 'probe/build.py', '--jni-dir', args.jni_dir,
                   '--out', out / 'apk', '--app-dir', app, '--payload-dir', payload,
                   '--apk-name', 'rph-android-single-card-debug.apk', '--version-name', '0.1-single-card']
        if args.debug_keystore:
            command += ['--debug-keystore', args.debug_keystore]
        run(command)
    print(out / 'apk/rph-android-single-card-debug.apk')


if __name__ == '__main__':
    main()
