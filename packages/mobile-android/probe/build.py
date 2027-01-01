"""复用 DSH 无 Gradle 构建链，仅装配单 ABI Node/SQLite 探针。"""
import argparse
import os
from pathlib import Path
import subprocess
import zipfile


def run(*args):
    print(subprocess.list2cmdline([str(arg) for arg in args]), flush=True)
    subprocess.run([str(arg) for arg in args], check=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--jni-dir', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--debug-keystore', type=Path)
    parser.add_argument('--app-dir', type=Path)
    parser.add_argument('--payload-dir', type=Path)
    parser.add_argument('--apk-name', default='rph-android-probe-debug.apk')
    parser.add_argument('--version-name', default='0.1-probe')
    args = parser.parse_args()
    root = Path(__file__).resolve().parent
    app = args.app_dir.resolve() if args.app_dir else root
    jdk = Path(os.environ['JAVA_HOME'])
    sdk = Path(os.environ['ANDROID_SDK_ROOT'])
    tools = sdk / 'build-tools' / '34.0.0'
    android = sdk / 'platforms' / 'android-34' / 'android.jar'
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    classes = out / 'classes'
    dex = out / 'dex'
    classes.mkdir()
    dex.mkdir()
    run(jdk / 'bin/javac.exe', '-encoding', 'UTF-8', '-source', '8', '-target', '8', '-bootclasspath', android,
        '-classpath', android, '-d', classes, *app.glob('src/**/*.java'))
    run(jdk / 'bin/java.exe', '-cp', tools / 'lib/d8.jar', 'com.android.tools.r8.D8',
        '--min-api', '29', '--lib', android, '--output', dex, *classes.rglob('*.class'))
    run(tools / 'aapt2.exe', 'link', '-o', out / 'unsigned.apk', '-I', android,
        '--manifest', app / 'AndroidManifest.xml', '--min-sdk-version', '29',
        '--target-sdk-version', '34', '--version-code', '1', '--version-name', args.version_name)
    with zipfile.ZipFile(out / 'unsigned.apk', 'a', compression=zipfile.ZIP_DEFLATED) as apk:
        apk.write(dex / 'classes.dex', 'classes.dex')
        for library in sorted(args.jni_dir.glob('*.so')):
            apk.write(library, f'lib/arm64-v8a/{library.name}')
        for asset in sorted((app / 'assets').rglob('*')):
            if asset.is_file():
                apk.write(asset, 'assets/' + asset.relative_to(app / 'assets').as_posix())
        if args.payload_dir:
            for asset in sorted(args.payload_dir.rglob('*')):
                if asset.is_file():
                    apk.write(asset, 'assets/runtime/' + asset.relative_to(args.payload_dir).as_posix())
        for notice in sorted((root / 'vendor').rglob('*')):
            if notice.is_file():
                apk.write(notice, 'assets/licenses/' + notice.relative_to(root / 'vendor').as_posix())
    run(tools / 'zipalign.exe', '-p', '4', out / 'unsigned.apk', out / 'aligned.apk')
    keystore = args.debug_keystore or out / 'probe-debug.keystore'
    if args.debug_keystore is None:
        run(jdk / 'bin/keytool.exe', '-genkeypair', '-keystore', keystore, '-storepass', 'android',
            '-keypass', 'android', '-alias', 'androiddebugkey', '-dname',
            'CN=RPH Probe Debug,O=Android,C=US', '-keyalg', 'RSA', '-validity', '3650')
    apk = out / args.apk_name
    run(jdk / 'bin/java.exe', '-jar', tools / 'lib/apksigner.jar', 'sign',
        '--ks', keystore, '--ks-pass', 'pass:android', '--key-pass', 'pass:android',
        '--ks-key-alias', 'androiddebugkey', '--v4-signing-enabled', 'false',
        '--out', apk, out / 'aligned.apk')
    run(jdk / 'bin/java.exe', '-jar', tools / 'lib/apksigner.jar', 'verify', apk)
    run(tools / 'aapt2.exe', 'dump', 'badging', apk)
    print(f'APK={apk} bytes={apk.stat().st_size}', flush=True)


if __name__ == '__main__':
    main()
