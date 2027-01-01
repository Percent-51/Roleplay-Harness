"""复用本仓 probe 的 javac/d8/aapt2/zipalign/apksigner，无 Gradle 构建全引擎 APK。"""
import argparse
import json
import os
import re
from pathlib import Path
import struct
import subprocess
import shutil
from tempfile import TemporaryDirectory, mkdtemp
import zipfile
from xml.etree import ElementTree


def storage_root():
    root = Path(os.environ.get('RPH_STORAGE_ROOT', Path.home() / 'RPH-Storage'))
    if not root.is_absolute():
        raise ValueError('RPH_STORAGE_ROOT 必须是绝对路径')
    return root.resolve()


SIGNING = storage_root() / 'signing'
PREVIEW_SHA256 = 'B17F6CF83601A6AE04ABC042F1D1CC58D88635349AD27C9E433EB6BF76604FA4'
FIRST_PREVIEW = 30
JAVA_PACKAGE = 'io.github.rph.androidfull'
PUBLIC_ID = 'io.github.percent51.roleplayharness'
PUBLIC_APK = 'RoleplayHarness-Android-arm64.apk'


def signing_password(public=False):
    # Never propagate the signing environment into the staging or Java process.
    injected = os.environ.pop('RPH_PREVIEW_STORE_PASSWORD', None)
    if not public and injected is not None:
        password = injected.encode('utf-8')
    else:
        import ctypes as c
        from ctypes import wintypes as w

        class Blob(c.Structure):
            _fields_ = [('size', w.DWORD), ('data', c.c_void_p)]

        filename = 'rph-public.password.dpapi' if public else 'rph-preview.password.dpapi'
        raw = (SIGNING / filename).read_bytes()
        data = c.create_string_buffer(raw)
        source, output = Blob(len(raw), c.addressof(data)), Blob()
        unprotect = c.WinDLL('crypt32', use_last_error=True).CryptUnprotectData
        unprotect.argtypes = [c.POINTER(Blob), c.c_void_p, c.c_void_p, c.c_void_p, c.c_void_p, w.DWORD, c.POINTER(Blob)]
        unprotect.restype = w.BOOL
        if not unprotect(c.byref(source), None, None, None, None, 1, c.byref(output)):
            raise RuntimeError('当前 Windows 用户无法解锁签名凭据')
        try:
            password = c.string_at(output.data, output.size)
        finally:
            c.memset(output.data, 0, output.size)
            c.windll.kernel32.LocalFree(c.c_void_p(output.data))
    if not password or b'\n' in password or b'\r' in password:
        raise ValueError('签名口令无效')
    return password


def check_signing_key(jdk, keystore, password, alias, expected):
    result = subprocess.run([jdk / 'bin/keytool.exe', '-J-Duser.language=en', '-J-Duser.country=US',
                             '-list', '-v', '-storetype', 'PKCS12', '-keystore', keystore, '-alias', alias],
                            input=password + b'\n', capture_output=True, check=True)
    fingerprint = re.search(rb'SHA256:\s*([A-Fa-f0-9:]+)', result.stdout)
    if (b'PrivateKeyEntry' not in result.stdout or not fingerprint or
            fingerprint[1].replace(b':', b'').upper() != expected.encode()):
        raise ValueError('签名身份不匹配')


def apk_version(tools, apk):
    info = subprocess.check_output([tools / 'aapt2.exe', 'dump', 'badging', apk.name], cwd=apk.parent)
    match = re.search(rb"package: name='io\.github\.rph\.androidfull' versionCode='([0-9]+)'", info)
    if not match:
        raise ValueError('内测包名或版本不可用')
    return int(match[1])


def verify_certificate(jdk, tools, apk, expected):
    report = subprocess.check_output([jdk / 'bin/java.exe', '-jar', tools / 'lib/apksigner.jar',
                                      'verify', '--print-certs', apk])
    signers = re.findall(rb'certificate SHA-256 digest: ([a-fA-F0-9]+)', report)
    if [digest.upper() for digest in signers] != [expected.encode()]:
        raise ValueError('APK 签名与本渠道不一致')


def verify_preview_apk(jdk, tools, apk):
    verify_certificate(jdk, tools, apk, PREVIEW_SHA256)
    return apk_version(tools, apk)


def check_version(code, previous):
    if not 1 <= code <= 2100000000:
        raise ValueError('version-code 超出 Android 有效范围')
    if previous is None and code != FIRST_PREVIEW:
        raise ValueError('首版内测使用 30；升级必须提供 --previous-preview')
    if previous is not None and previous < FIRST_PREVIEW:
        raise ValueError('前包版本早于首版内测')
    if previous is not None and code <= previous:
        raise ValueError('内测版本号必须高于上一版')


def public_options(args):
    if not args.public_id:
        if args.public_release or args.public_cert_sha256 is not None or args.previous_public:
            raise ValueError('公开签名参数必须配合 --public-id')
        return
    if not args.build_v27 or not args.release_head or args.dry_run or args.apk_name is not None:
        raise ValueError('--public-id 需要 --build-v27 --release-head，使用固定输出文件名')
    if not (args.unsigned or args.public_release):
        raise ValueError('--public-id 只允许 --unsigned 或 --public-release')
    if args.version_code is None or not 1 <= args.version_code <= 2100000000:
        raise ValueError('请指定有效的 --version-code')
    if not re.fullmatch(r'[0-9][a-zA-Z0-9.+_-]*', args.version_name or ''):
        raise ValueError('请指定以数字开头的公开版本名 --version-name')
    if args.unsigned:
        if args.public_cert_sha256 is not None or args.previous_public:
            raise ValueError('未签候选不接收签名或前包参数')
        return
    if not re.fullmatch('[0-9A-Fa-f]{64}', args.public_cert_sha256 or ''):
        raise ValueError('请提供已独立核定的公开证书指纹 --public-cert-sha256')
    args.public_cert_sha256 = args.public_cert_sha256.upper()
    if args.public_cert_sha256 == PREVIEW_SHA256:
        raise ValueError('公开版不能使用内测证书')
    if (args.version_code == 1) != (args.previous_public is None):
        raise ValueError('首次公开版使用 1；升级必须提供 --previous-public')


def public_manifest(source):
    # Only the application ID changes. Component and generated R names stay in the Java package.
    ElementTree.register_namespace('android', 'http://schemas.android.com/apk/res/android')
    tree = ElementTree.parse(source)
    manifest = tree.getroot()
    if manifest.get('package') != JAVA_PACKAGE:
        raise ValueError('原生清单与 Java 包不一致')
    manifest.set('package', PUBLIC_ID)
    name = '{http://schemas.android.com/apk/res/android}name'
    for tag, cls in [('activity', 'FullAppActivity'), ('service', 'TurnKeepAliveService')]:
        component = manifest.find('application/' + tag)
        if component is None or component.get(name) != '.' + cls:
            raise ValueError('原生组件声明已变化：' + cls)
        component.set(name, JAVA_PACKAGE + '.' + cls)
    return tree


def public_version(tools, apk, version_name=None):
    info = subprocess.check_output([tools / 'aapt2.exe', 'dump', 'badging', apk.name], cwd=apk.parent)
    package = re.search(rb"^package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']*)'", info, re.M)
    launch = re.search(rb"^launchable-activity: name='([^']+)'", info, re.M)
    if (not package or package[1] != PUBLIC_ID.encode() or not launch or
            launch[1] != (JAVA_PACKAGE + '.FullAppActivity').encode() or
            (version_name is not None and package[3] != version_name.encode())):
        raise ValueError('公开 APK 包名、版本或启动入口不符')
    return int(package[2])


def check_public_predecessor(jdk, tools, args):
    if args.previous_public:
        verify_certificate(jdk, tools, args.previous_public, args.public_cert_sha256)
        if not 1 <= public_version(tools, args.previous_public) < args.version_code:
            raise ValueError('公开版本号必须高于上次发布的公开 APK')


def debug_keystore(jdk, override, home=None):
    legacy = storage_root() / 'builds/android-probe-20261130-apk/probe-debug.keystore'
    if override is not None:
        if not override.is_file():
            raise FileNotFoundError(override)
        return override.resolve()
    if legacy.is_file():
        return legacy
    directory = home or Path(os.environ.get('ANDROID_USER_HOME') or Path.home() / '.android')
    target = directory / 'debug.keystore'
    if not target.exists():
        directory.mkdir(parents=True, exist_ok=True)
        # Windows rename 不覆盖已有签名。并发首构建也只采用同一把完整写好的调试密钥。
        with TemporaryDirectory(dir=directory) as tmp:
            key = Path(tmp) / target.name
            subprocess.run([jdk / 'bin/keytool.exe', '-genkeypair', '-keystore', key,
                            '-alias', 'androiddebugkey', '-dname', 'CN=Android Debug,O=Android,C=US',
                            '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-storetype', 'PKCS12'],
                           input=b'android\nandroid\n', check=True)
            try:
                key.rename(target)
            except FileExistsError:
                if not target.is_file():
                    raise
    return target.resolve(strict=True)


# 正式交付的本机供件不从目录扫描得出，防止夹带临时字体、测试许可或无关动态库。
V27_FONTS = ('NotoSansSC-Bold.woff2', 'NotoSansSC-Medium.woff2', 'NotoSansSC-Regular.woff2',
             'rph-sans-sc-subset.woff2')
V27_NOTICES = ('NOTICE.md', 'termux-lock.json', 'LICENSE.NotoSansSC', 'LICENSE.c-ares',
               'LICENSE.dsh-tavern', 'LICENSE.icu-node-bundled', 'LICENSE.libcxx', 'LICENSE.nodejs-lts',
               'LICENSE.openssl', 'LICENSE.sqlite', 'LICENSE.zlib')


def check_arm64(library):
    size = library.stat().st_size
    with library.open('rb') as source:
        header = source.read(64)
        if (len(header) != 64 or header[:7] != b'\x7fELF\x02\x01\x01'
                or struct.unpack_from('<HHI', header, 16) != (3, 183, 1)):  # ET_DYN / EM_AARCH64
            raise ValueError('不是 ARM64 Android 原生库：' + library.name)
        table, = struct.unpack_from('<Q', header, 32)
        entry_size, entries = struct.unpack_from('<HH', header, 54)
        if table < 64 or entry_size != 56 or table + entries * entry_size > size:
            raise ValueError('ELF 程序头不完整：' + library.name)
        source.seek(table)
        loaded = False
        for _ in range(entries):
            kind, _, offset, address, _, length, memory, align = struct.unpack('<II6Q', source.read(entry_size))
            if kind != 1:  # PT_LOAD
                continue
            if length > memory or offset + length > size:
                raise ValueError('ELF 加载段不完整：' + library.name)
            if align < 16384 or align & (align - 1) or offset % align != address % align:
                raise ValueError('ELF 加载段不支持 16 KiB 页：' + library.name)
            loaded = True
        if not loaded:
            raise ValueError('ELF 缺少加载段：' + library.name)


OPENING_ASSET = 'assets/opening/film.mp4'
OPENING_SOURCE = 'RPH-Hello-World-B-9x16-centered.mp4'


def opening_files(media_dir, build_v27):
    if media_dir is None:
        return {}
    if not build_v27:
        raise ValueError('--opening-media-dir 仅用于 --build-v27')
    film = media_dir / OPENING_SOURCE
    if not film.is_file() or not film.stat().st_size:
        raise ValueError('缺少非空的 Android 开屏定稿：' + OPENING_SOURCE)
    return {OPENING_ASSET: film}


def shell_files(app, dex, libraries, build_v27, media_dir=None):
    opening = opening_files(media_dir, build_v27)
    fonts, notices = V27_FONTS, V27_NOTICES
    if not build_v27:
        # 旧客户端复现仍按当时供件目录选择。
        fonts = sorted(p.name for p in (app / 'assets/fonts').glob('*.woff2'))
        notices = sorted(p.name for p in (app / 'vendor').iterdir()
                         if p.is_file() and (p.name.startswith('LICENSE.') or p.name in ('NOTICE.md', 'termux-lock.json')))
    return {
        'classes.dex': dex / 'classes.dex',
        'assets/export-bridge.js': app / 'assets/export-bridge.js',
        **opening,
        **{'lib/arm64-v8a/' + lib.name: lib for lib in libraries},
        **{'assets/fonts/' + name: app / 'assets/fonts' / name for name in fonts},
        **{'assets/licenses/' + name: app / 'vendor' / name for name in notices},
    }


def write_shell(apk, shell):
    for name, path in shell.items():
        # AssetManager.openFd requires the original, directly seekable bytes.
        apk.write(path, name, compress_type=zipfile.ZIP_STORED if name == OPENING_ASSET else None)


def verify_shell(apk, expected):
    actual = [name for name in apk.namelist()
              if not name.startswith('assets/payload/') and (name.startswith(('lib/', 'assets/')) or name.endswith('.dex'))]
    if sorted(actual) != sorted(expected):
        raise ValueError('APK 原生文件有缺件、额外项或重名文件')
    for name, path in expected.items():
        if name == OPENING_ASSET and apk.getinfo(name).compress_type != zipfile.ZIP_STORED:
            raise ValueError('Android 开屏影片必须不压缩')
        with apk.open(name) as entry, path.open('rb') as source:
            while True:
                chunk = entry.read(1 << 20)
                if chunk != source.read(1 << 20):
                    raise ValueError('APK 与同次原生输入不一致：' + name)
                if not chunk:
                    break


def verify_v27(apk_path, out, libraries, media_dir=None):
    with zipfile.ZipFile(apk_path) as apk:
        prefix = 'assets/payload/'
        payload = out / 'payload'
        identity = json.loads((payload / 'payload-manifest.json').read_bytes())['clientBuild']
        if (identity['entryPoint'] != 'packages/client/v27-mobile-ui/entry.mjs'
                or 'packages/client/v27-mobile-ui/external-migration.mjs' not in identity['modules']
                or not {'packages/client/runtime-shell/st-panel-assets.mjs',
                        'packages/client/runtime-shell/st-panel-memory.mjs',
                        'packages/client/runtime-shell/st-author-panel-runtime.mjs'}.issubset(identity['modules'])
                or not {'packages/compatibility/st-panel-declarations.mjs',
                        'packages/desktop-product/st-panel-resource-host.mjs'}.issubset(identity['runtimeFiles'])):
            raise ValueError('缺少 v27 正式入口或运行闭包验收记录')
        release = json.loads((payload / 'release-02.json').read_bytes())
        paths = [row['path'] for row in release['files']]
        if not set(identity['runtimeFiles']).issubset(paths):
            raise ValueError('合装清单缺少已验收运行模块')
        if 'payload-manifest.json' not in paths:
            raise ValueError('APK 启动标记未登记到发行清单')
        expected = paths + ['release-02.json']
        actual = [name[len(prefix):] for name in apk.namelist() if name.startswith(prefix)]
        if len(set(expected)) != len(expected) or sorted(actual) != sorted(expected):
            raise ValueError('APK 载荷有缺件、额外项或重名文件')
        # 以本次通过宿主门禁的 staging 为准，不信任 APK 自带清单。
        for name in expected:
            if apk.read(prefix + name) != (payload / name).read_bytes():
                raise ValueError('APK 与同次载荷字节不一致：' + name)
        for key, name in [('bundle', 'client.js'), ('license', 'client.dependencies-LICENSE.txt')]:
            row = identity[key]
            if row not in release['files'] or row['path'] != 'assets/rph-0.2/' + name:
                raise ValueError('APK 的交付清单不一致：' + name)
            data = apk.read(prefix + row['path'])
            if not data or data != (out / 'client' / name).read_bytes():
                raise ValueError('APK 的客户端与同次编译输出不一致：' + name)
        verify_shell(apk, shell_files(Path(__file__).resolve().parent, out / 'dex', libraries, True, media_dir))


def validate_output(out, build_v27):
    builds = storage_root() / 'builds'
    if out.drive.lower() != builds.drive.lower():
        raise ValueError('--out 必须与构建目录同盘')
    if build_v27 and (out == builds or not out.is_relative_to(builds) or '..' in out.parts):
        raise ValueError(f'--build-v27 的 --out 必须位于 {builds.as_posix()}/ 下')


def prepare_output(out, dry_run):
    try:
        out.mkdir(parents=True, exist_ok=False)
    except FileExistsError:
        if not out.is_dir():
            raise FileExistsError('--out 已被文件占用') from None
        if not dry_run:
            raise FileExistsError('生成安装包时 --out 必须是尚不存在的目录') from None
        return Path(mkdtemp(prefix='preflight-', dir=out))
    return out


def main():
    parser = argparse.ArgumentParser()
    client = parser.add_mutually_exclusive_group(required=True)
    client.add_argument('--client-bundle', type=Path)
    client.add_argument('--build-v27', action='store_true')
    parser.add_argument('--opening-media-dir', type=Path, help='仅 v27：品牌定稿目录，只装入指定竖版开屏影片')
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--st-distribution-root', type=Path, help='干净的 SillyTavern 1.19.0 原版目录')
    parser.add_argument('--node', type=Path,
                        default=Path(shutil.which('node') or Path.home() / '.local/bin/node.exe'))
    parser.add_argument('--jni-dir', type=Path,
                        default=storage_root() / 'tools/android-node-arm64/jniLibs-arm64-v8a')
    signing = parser.add_mutually_exclusive_group()
    signing.add_argument('--unsigned', action='store_true', help='完成 APK 组装及独立回读，不访问任何签名凭据')
    parser.add_argument('--release-head', help='双端固定同一当前 Git 提交，使用已提交客户端与后端')
    parser.add_argument('--public-id', action='store_true', help='使用独立的公开版应用 ID')
    signing.add_argument('--public-release', action='store_true', help='仅以专用公开证书签名 v27')
    parser.add_argument('--public-cert-sha256', help='独立核定的公开版证书指纹，64 位十六进制')
    parser.add_argument('--previous-public', type=Path, help='升级用的上次已发布公开 APK')
    signing.add_argument('--preview', action='store_true', help='专用 Private Preview 签名，仅允许同次构建 v27')
    parser.add_argument('--backend-head', help='仅 v27 干跑：按当前完整 Git HEAD 取未提交后端文件的原文')
    parser.add_argument('--previous-preview', type=Path, help='上次发出的内测 APK，升级时校验签名和版本')
    parser.add_argument('--dry-run', action='store_true', help='核验构建输入、证书和载荷，不组装签名 APK')
    signing.add_argument('--debug-keystore', type=Path, help='指定已有调试签名；默认复用探针或 Android 用户调试签名，缺失则生成')
    parser.add_argument('--version-code', type=int)
    parser.add_argument('--version-name')
    parser.add_argument('--apk-name', type=str)
    args = parser.parse_args()
    try:
        public_options(args)
        if args.version_code is None:
            args.version_code = 1
        if args.version_name is None:
            args.version_name = '0.2-full-app'
        opening_files(args.opening_media_dir, args.build_v27)
    except ValueError as error:
        parser.error(str(error))
    if args.backend_head is not None and not (args.dry_run and args.build_v27 and re.fullmatch('[0-9a-f]{40}', args.backend_head)):
        parser.error('--backend-head 仅用于 --build-v27 --dry-run，须提供完整提交号')
    if args.unsigned and (args.dry_run or not args.build_v27 or args.apk_name):
        parser.error('--unsigned 只用于 --build-v27 完整组装，输出固定为 aligned.apk')
    if args.release_head is not None and not (args.build_v27 and not args.backend_head and re.fullmatch('[0-9a-f]{40}', args.release_head)):
        parser.error('--release-head 只允许同次编译且不得与后端替换混用')
    app = Path(__file__).resolve().parent
    out = args.out.resolve()
    try:
        validate_output(out, args.build_v27)
    except ValueError as exc:
        parser.error(str(exc))
    jdk = Path(os.environ.get('JAVA_HOME', storage_root() / 'tools/jdk/jdk-17.0.21.1+2'))
    sdk = Path(os.environ.get('ANDROID_SDK_ROOT', storage_root() / 'tools/android-sdk'))
    tools = sdk / 'build-tools/34.0.0'
    android = sdk / 'platforms/android-34/android.jar'
    if args.previous_preview and not args.preview:
        parser.error('--previous-preview 需要 --preview')
    if args.unsigned or args.public_release:
        os.environ.pop('RPH_PREVIEW_STORE_PASSWORD', None)
        if args.public_release:
            check_public_predecessor(jdk, tools, args)
    elif args.preview:
        if not args.build_v27:
            parser.error('--preview 只允许 --build-v27')
        password = signing_password()
        keystore, alias = SIGNING / 'rph-preview.keystore', 'rph-preview'
        previous = verify_preview_apk(jdk, tools, args.previous_preview) if args.previous_preview else None
        check_version(args.version_code, previous)
        check_signing_key(jdk, keystore, password, alias, PREVIEW_SHA256)
    else:
        os.environ.pop('RPH_PREVIEW_STORE_PASSWORD', None)
        password, alias = b'android', 'androiddebugkey'
        if not args.dry_run or args.debug_keystore is not None:
            keystore = debug_keystore(jdk, args.debug_keystore)
    default_name = 'rph-private-preview.apk' if args.preview else 'rph-android-full-app-debug.apk'
    apk_name = PUBLIC_APK if args.public_id else args.apk_name or default_name
    if Path(apk_name).name != apk_name or not apk_name.lower().endswith('.apk') or apk_name.lower() in ('unsigned.apk', 'aligned.apk'):
        parser.error('--apk-name 必须为独立 APK 文件名')
    try:
        out = prepare_output(out, args.dry_run)
    except FileExistsError as exc:
        parser.error(str(exc))
    if args.dry_run:
        print(f'Preflight output: {out}', flush=True)
    payload = out / 'payload'
    classes = out / 'classes'
    dex = out / 'dex'
    classes.mkdir()
    dex.mkdir()
    with (out / 'build-log.txt').open('x', encoding='utf-8') as log:
        def run(*command, stdin=None):
            # SDK 34 Windows 原生工具按窄字符读取参数，工作目录本身可以含中文。
            cwd = out if Path(command[0]).name in ('aapt2.exe', 'zipalign.exe') else None
            command = [str(value.relative_to(out)) if cwd and isinstance(value, Path) and value.is_relative_to(out)
                       else str(value) for value in command]
            print(subprocess.list2cmdline(command), flush=True)
            log.write(subprocess.list2cmdline(command) + '\n')
            log.flush()
            subprocess.run(command, stdout=log, stderr=subprocess.STDOUT, check=True,
                           input=stdin, cwd=cwd)

        source = ['--build-v27'] if args.build_v27 else ['--client-bundle', args.client_bundle.resolve()]
        if args.st_distribution_root is not None:
            source.extend(['--st-distribution-root', args.st_distribution_root.resolve()])
        if args.release_head:
            source.extend(['--release-head', args.release_head])
        if args.backend_head:
            source.extend(['--backend-head', args.backend_head])
        run(args.node, app / 'stage.mjs', *source, '--out', payload)
        # 原生页复用应用图标；先由 aapt2 生成 R.java，再用 Java 8 编译。
        resources = out / 'res-input'
        shutil.copytree(app / 'res', resources)
        manifest = out / 'AndroidManifest.xml'
        if args.public_id:
            public_manifest(app / 'AndroidManifest.xml').write(manifest, encoding='utf-8', xml_declaration=True)
        else:
            shutil.copyfile(app / 'AndroidManifest.xml', manifest)
        generated = out / 'generated'
        generated.mkdir()
        run(tools / 'aapt2.exe', 'compile', '--dir', resources, '-o', out / 'resources.zip')
        run(tools / 'aapt2.exe', 'link', '-o', out / 'unsigned.apk', '-I', android,
            '--manifest', manifest, '--min-sdk-version', '29',
            '--target-sdk-version', '34', '--version-code', str(args.version_code),
            '--version-name', args.version_name,
            *(['--custom-package', JAVA_PACKAGE] if args.public_id else []),
            '--java', generated, out / 'resources.zip')
        run(jdk / 'bin/javac.exe', '-encoding', 'UTF-8', '-source', '8', '-target', '8',
            '-bootclasspath', os.pathsep.join([str(tools / 'core-lambda-stubs.jar'), str(android)]),
            '-classpath', android, '-d', classes, *sorted(app.glob('src/**/*.java')),
            *sorted(generated.rglob('*.java')))
        run(jdk / 'bin/java.exe', '-cp', tools / 'lib/d8.jar', 'com.android.tools.r8.D8',
            '--min-api', '29', '--lib', android, '--output', dex, *sorted(classes.rglob('*.class')))
        # JNI inputs are the ten audited ARM64 libraries in vendor/NOTICE.md, not a directory snapshot.
        libraries = [args.jni_dir.resolve() / f'lib{name}.so' for name in (
            'node', 'c++_shared', 'cares', 'sqlite3', 'tcrypto', 'ticudata', 'ticui18n', 'ticuuc', 'tssl', 'tz')]
        shell = shell_files(app, dex, libraries, args.build_v27, args.opening_media_dir)
        for path in shell.values():
            if not path.is_file() or not path.stat().st_size:
                raise ValueError('原生构建供件缺失或为空：' + path.name)
        if args.build_v27:
            for library in libraries:
                check_arm64(library)
        if args.preview and apk_version(tools, out / 'unsigned.apk') != args.version_code:
            raise ValueError('内测清单版本与申请不符')
        if args.dry_run:
            print(f'Preflight OK: alias={alias} versionCode={args.version_code} ARM64={len(libraries)} unsigned only')
            return
        with zipfile.ZipFile(out / 'unsigned.apk', 'a', compression=zipfile.ZIP_DEFLATED) as apk:
            write_shell(apk, shell)
            for asset in sorted(payload.rglob('*')):
                if asset.is_file():
                    apk.write(asset, 'assets/payload/' + asset.relative_to(payload).as_posix())
        run(tools / 'zipalign.exe', '-p', '4', out / 'unsigned.apk', out / 'aligned.apk')
        if args.release_head:
            actual = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=app, text=True).strip()
            if actual != args.release_head:
                raise ValueError('组装中 HEAD 已变化，不接受混版候选')
            subprocess.run(['git', 'diff', '--quiet', args.release_head, '--', '.'], cwd=app, check=True)
        if args.public_id and public_version(tools, out / 'aligned.apk', args.version_name) != args.version_code:
            raise ValueError('公开版未签候选版本号不一致')
        if args.unsigned or args.public_release:
            verify_v27(out / 'aligned.apk', out, libraries, args.opening_media_dir)
        if args.unsigned:
            run(tools / 'aapt2.exe', 'dump', 'badging', out / 'aligned.apk')
            log.write('Unsigned v27 readback: full payload, client, license and ARM64 inventory verified\n')
            print(f'Unsigned APK checked: {out / "aligned.apk"}; not installable')
            return
        if args.public_release:
            # Do not unlock the long-term key until all checks on the actual input to signing pass.
            keystore, alias = SIGNING / 'rph-public.keystore', 'rph-public'
            for path in [keystore, SIGNING / 'rph-public.password.dpapi']:
                real = path.resolve(strict=True)
                if real.is_relative_to(app.parents[2]) or real.parent != SIGNING or not real.is_file():
                    raise ValueError('公开签名文件必须位于仓外专用签名目录')
            password = signing_password(public=True)
            check_signing_key(jdk, keystore, password, alias, args.public_cert_sha256)
        apk = out / apk_name
        run(jdk / 'bin/java.exe', '-jar', tools / 'lib/apksigner.jar', 'sign',
            '--ks', keystore, '--ks-pass', 'stdin', '--key-pass', 'stdin',
            '--ks-key-alias', alias, '--v4-signing-enabled', 'false',
            '--out', apk, out / 'aligned.apk', stdin=(password + b'\n') * 2)
        if args.public_release:
            verify_certificate(jdk, tools, apk, args.public_cert_sha256)
            if public_version(tools, apk, args.version_name) != args.version_code:
                raise ValueError('公开版签名后版本号不一致')
        elif args.preview:
            if verify_preview_apk(jdk, tools, apk) != args.version_code:
                raise ValueError('签名后版本号不一致')
        else:
            run(jdk / 'bin/java.exe', '-jar', tools / 'lib/apksigner.jar', 'verify', '--verbose', apk)
        run(tools / 'aapt2.exe', 'dump', 'badging', apk)
        if args.build_v27:
            verify_v27(apk, out, libraries, args.opening_media_dir)
            log.write('v27 ZIP readback: full payload, manifests, same-build UI and license, DEX, bridge, ARM64 libraries, fonts and notices verified\n')
    print(f'APK={apk} bytes={apk.stat().st_size}', flush=True)


if __name__ == '__main__':
    main()
