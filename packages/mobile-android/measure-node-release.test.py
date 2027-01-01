import importlib.util
import io
import pathlib
import struct
import unittest
import zipfile
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("measure_node_release", pathlib.Path(__file__).with_name("measure-node-release.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class Response(io.BytesIO):
    def __init__(self, body, status=206, content_range="bytes 4-7/10"):
        super().__init__(body)
        self.status = status
        self.headers = {"Content-Range": content_range}


class ReleaseMeasurementTests(unittest.TestCase):
    def test_zip_central_directory_reports_sizes_without_inflating_libraries(self):
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("bin/arm64-v8a/libnode.so", b"node" * 100)
            archive.writestr("include/node/node.h", b"header")
        data = stream.getvalue()
        eocd = data.rfind(b"PK\x05\x06")
        values = struct.unpack_from("<IHHHHIIH", data, eocd)
        rows = module.central_rows(data[values[6]:values[6] + values[5]])
        self.assertEqual(rows[0]["bytes"], 400)
        self.assertLess(rows[0]["zipDeflateBytes"], rows[0]["bytes"])
        self.assertEqual(rows[1]["path"], "include/node/node.h")

    def test_mock_range_success(self):
        with patch.object(module.urllib.request, "urlopen", return_value=Response(b"node")) as fetch:
            self.assertEqual(module.read_range("https://example.invalid/asset", 4, 7), b"node")
            self.assertEqual(fetch.call_args.args[0].headers["Range"], "bytes=4-7")

    def test_mock_wrong_status_and_truncated_body_do_not_become_valid_sizes(self):
        for response in [Response(b"node", status=200), Response(b"no")]:
            with patch.object(module.urllib.request, "urlopen", return_value=response):
                with self.assertRaises(ValueError):
                    module.read_range("https://example.invalid/asset", 4, 7)


if __name__ == "__main__":
    unittest.main()
