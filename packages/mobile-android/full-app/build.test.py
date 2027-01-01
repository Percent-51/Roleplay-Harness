import runpy
from argparse import Namespace
import unittest
from pathlib import Path, PureWindowsPath
from unittest.mock import patch
from tempfile import TemporaryDirectory

build = runpy.run_path(str(Path(__file__).with_name('build.py')))


class PrivatePreview(unittest.TestCase):
    def test_v27_requires_client_build_root(self):
        check = build['validate_output']
        drive = PureWindowsPath('E:/')
        root = drive / 'RPH-Storage'
        with patch.dict('os.environ', RPH_STORAGE_ROOT=root.as_posix()):
            check(PureWindowsPath(root.as_posix().lower()) / 'builds' / 'ip1', True)
            check(drive / 'other', False)
            with self.assertRaisesRegex(ValueError, (root / 'builds').as_posix() + '/'):
                check(root / 'builds-old' / 'ip1', True)
            with self.assertRaises(ValueError):
                check(PureWindowsPath('D:/') / 'other', False)

    def test_v27_custom_root(self):
        with TemporaryDirectory() as temp, patch.dict('os.environ', RPH_STORAGE_ROOT=temp):
            check = build['validate_output']
            root = Path(temp).resolve()
            check(root / 'builds' / '干跑', True)
            for path in [root / 'builds', root / 'builds-old' / 'bad', root / 'builds' / '..' / 'bad']:
                with self.assertRaises(ValueError):
                    check(path, True)

    def test_new_output_keeps_direct_layout(self):
        with TemporaryDirectory() as root:
            for dry_run in (True, False):
                out = Path(root, 'nested', str(dry_run))
                self.assertEqual(build['prepare_output'](out, dry_run), out)
                self.assertTrue(out.is_dir())

    def test_dry_runs_isolate_empty_and_populated_output(self):
        with TemporaryDirectory() as root:
            out = Path(root)
            first = build['prepare_output'](out, True)
            (first / 'build-log.txt').write_bytes(b'first')
            (out / 'payload').mkdir()
            (out / 'build-log.txt').write_bytes(b'old')
            second = build['prepare_output'](out, True)
            self.assertNotEqual(first, second)
            for run in (first, second):
                self.assertEqual(run.parent, out)
                self.assertTrue(run.name.startswith('preflight-'))
            self.assertEqual(list(second.iterdir()), [])
            self.assertEqual((first / 'build-log.txt').read_bytes(), b'first')
            self.assertEqual((out / 'build-log.txt').read_bytes(), b'old')
            self.assertTrue((out / 'payload').is_dir())

    def test_package_rejects_existing_directory(self):
        with TemporaryDirectory() as root:
            with self.assertRaisesRegex(FileExistsError, '--out'):
                build['prepare_output'](Path(root), False)
            self.assertEqual(list(Path(root).iterdir()), [])

    def test_file_cannot_be_output(self):
        with TemporaryDirectory() as root:
            out = Path(root, 'occupied')
            out.write_bytes(b'old')
            for dry_run in (True, False):
                with self.assertRaisesRegex(FileExistsError, '--out'):
                    build['prepare_output'](out, dry_run)
            self.assertEqual(out.read_bytes(), b'old')

    def test_version(self):
        check = build['check_version']
        check(30, None)
        check(31, 30)
        for code, previous in [(31, None), (30, 29), (0, None), (30, 30), (29, 30), (2100000001, 30)]:
            with self.assertRaises(ValueError):
                check(code, previous)

    def test_signed_predecessor(self):
        verify = build['verify_preview_apk']
        good = b'Signer #1 certificate SHA-256 digest: ' + build['PREVIEW_SHA256'].lower().encode() + b'\n'
        manifest = b"package: name='io.github.rph.androidfull' versionCode='30' versionName='IP1'"
        def inspect():
            return verify(Path('jdk'), Path('tools'), Path('previous.apk'))
        with patch('subprocess.check_output', side_effect=[good, manifest]):
            self.assertEqual(inspect(), 30)
        for results in [[good + good], [good[:-5] + b'0000'], [good, manifest.replace(b'androidfull', b'other')]]:
            with patch('subprocess.check_output', side_effect=results), self.assertRaises(ValueError):
                inspect()

    def test_debug_override(self):
        with TemporaryDirectory() as root:
            override = Path(root, 'debug.keystore')
            with self.assertRaises(FileNotFoundError):
                build['debug_keystore'](None, override)
            override.touch()
            self.assertEqual(build['debug_keystore'](None, override), override.resolve())


class PublicChannel(unittest.TestCase):
    # Only non-secret metadata is exercised here. These tests never create or access a key.
    def options(self, **fields):
        args = Namespace(public_id=True, unsigned=False, public_release=True,
                         public_cert_sha256='ab' * 32, previous_public=None,
                         build_v27=True, release_head='1' * 40, apk_name=None,
                         dry_run=False, version_code=1, version_name='0.1.2')
        vars(args).update(fields)
        build['public_options'](args)
        return args

    def test_channel_selection(self):
        self.options()
        self.options(unsigned=True, public_release=False, public_cert_sha256=None)
        self.options(version_code=2, previous_public=Path('previous.apk'))
        for fields in [dict(public_id=False), dict(build_v27=False), dict(release_head=None),
                       dict(public_release=False), dict(dry_run=True), dict(apk_name='other.apk'),
                       dict(version_name=None), dict(version_code=0), dict(version_code=2),
                       dict(previous_public=Path('previous.apk')), dict(public_cert_sha256=None),
                       dict(public_cert_sha256=build['PREVIEW_SHA256'].lower()),
                       dict(unsigned=True, public_release=False)]:
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                self.options(**fields)

    def test_components_keep_java_package(self):
        tree = build['public_manifest'](Path(__file__).with_name('AndroidManifest.xml'))
        self.assertEqual(tree.getroot().get('package'), 'io.github.percent51.roleplayharness')
        android = '{http://schemas.android.com/apk/res/android}'
        app = tree.find('application')
        self.assertEqual(app.get(android + 'label'), 'Roleplay Harness')
        self.assertEqual(app.find('activity').get(android + 'name'), 'io.github.rph.androidfull.FullAppActivity')
        self.assertEqual(app.find('service').get(android + 'name'), 'io.github.rph.androidfull.TurnKeepAliveService')
        self.assertEqual(app.find('service').get(android + 'exported'), 'false')

    def test_signed_public_upgrade(self):
        args = self.options(version_code=2, previous_public=Path('previous.apk'))
        check = build['check_public_predecessor']
        signed = b'Signer #1 certificate SHA-256 digest: ' + args.public_cert_sha256.encode() + b'\n'
        manifest = (b"package: name='io.github.percent51.roleplayharness' versionCode='1' versionName='0.1.2'\n"
                    b"launchable-activity: name='io.github.rph.androidfull.FullAppActivity' label='Roleplay Harness'\n")
        with patch('subprocess.check_output', side_effect=[signed, manifest]):
            check(Path('jdk'), Path('tools'), args)
        for reports in [[signed + signed], [signed.replace(b'AB', b'CD')],
                        [signed, manifest.replace(b'percent51.roleplayharness', b'rph.androidfull')],
                        [signed, manifest.replace(b'FullAppActivity', b'OtherActivity')],
                        [signed, manifest.replace(b"versionCode='1'", b"versionCode='2'")]]:
            with self.assertRaises(ValueError), patch('subprocess.check_output', side_effect=reports):
                check(Path('jdk'), Path('tools'), args)
        with patch('subprocess.check_output', return_value=manifest), self.assertRaises(ValueError):
            build['public_version'](Path('tools'), Path('current.apk'), '0.1.3')


if __name__ == '__main__':
    unittest.main()
