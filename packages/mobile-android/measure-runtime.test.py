import importlib.util
import json
import pathlib
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location("measure_runtime", pathlib.Path(__file__).with_name("measure-runtime.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class MeasurementTests(unittest.TestCase):
    def test_category_keeps_windows_node_out_of_assets_and_counts_dependencies(self):
        self.assertEqual(module.category("resources/app/runtime/node/node.exe"), "windows-node-excluded")
        self.assertEqual(module.category("resources/app/product/assets/client.js"), "web-bundle-and-notices")
        self.assertEqual(module.category("resources/app/product/node_modules/yaml/index.js"), "unbundled-node-modules")

    def test_actual_bytes_and_manifest_drift_are_both_reported(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            product = root / "resources/app/product"
            product.mkdir(parents=True)
            (product / "server.mjs").write_bytes(b"export const a=1;" * 100)
            (root / "resources/app/portable.json").write_text("{}", encoding="utf-8")
            (root / "release-02.json").write_text(json.dumps({"files": [
                {"path": "resources/app/product/server.mjs", "size": 1},
                {"path": "missing.mjs", "size": 2}]}), encoding="utf-8")
            result = module.measure_release(root)
            self.assertEqual(result["groups"]["service-source-and-resources"]["bytes"], 1700)
            self.assertLess(result["groups"]["service-source-and-resources"]["deflate6Bytes"], 1700)
            self.assertEqual(len(result["manifestSizeMismatches"]), 2)
            self.assertIn("resources/app/portable.json", result["filesNotInManifest"])

    def test_native_archive_separates_abis_and_uses_zip_entry_sizes(self):
        with tempfile.TemporaryDirectory() as directory:
            archive = pathlib.Path(directory) / "node.zip"
            with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as source:
                source.writestr("bin/arm64-v8a/libnode.so", b"node" * 100)
                source.writestr("include/node/node.h", b"headers")
            result = module.measure_node_archive(archive)
            self.assertEqual(result["archiveFiles"], 2)
            self.assertEqual(result["libraries"][0]["bytes"], 400)


if __name__ == "__main__":
    unittest.main()
