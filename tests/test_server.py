"""Exercise the real HTTP gateway against a tiny, deterministic model stub."""

from contextlib import contextmanager
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

import server


def classic():
    return {"model": "stub", "choices": [{
        "text": " hello world", "finish_reason": "length",
        "logprobs": {"tokens": [" hello", " world"],
                     "token_logprobs": [-0.4, -0.8],
                     "top_logprobs": [{" goodbye": -2.0, " hello": -0.4},
                                      {" world": -0.8, " moon": -1.2}]}}]}


class ModelStub(BaseHTTPRequestHandler):
    def do_POST(self):
        self.server.payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.authorization = self.headers.get("Authorization")
        self.server.request_path = self.path
        body = self.server.response
        if not isinstance(body, bytes):
            body = json.dumps(body).encode("utf-8")
        self.send_response(self.server.status)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


@contextmanager
def running(httpd):
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    try:
        yield httpd
    finally:
        httpd.shutdown()
        httpd.server_close()
        thread.join()


class GatewayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.directory = tempfile.TemporaryDirectory()
        cls.root = Path(cls.directory.name) / "web"
        cls.root.mkdir()
        (cls.root / "index.html").write_text("<h1>Forklight</h1>", encoding="utf-8")
        (cls.root / "app.js").write_text("export const n = 1;", encoding="utf-8")
        (cls.root / ".hidden").write_text("hidden", encoding="utf-8")
        (cls.root.parent / "private.txt").write_text("secret", encoding="utf-8")
        cls.upstream = ThreadingHTTPServer(("127.0.0.1", 0), ModelStub)
        cls.upstream_context = running(cls.upstream)
        cls.upstream_context.__enter__()
        config = server.Config("stub", f"http://127.0.0.1:{cls.upstream.server_port}/v1", "test-key")
        cls.gateway = server.make_server(0, config, cls.root)
        cls.gateway_context = running(cls.gateway)
        cls.gateway_context.__enter__()

    @classmethod
    def tearDownClass(cls):
        cls.gateway_context.__exit__(None, None, None)
        cls.upstream_context.__exit__(None, None, None)
        cls.directory.cleanup()

    def setUp(self):
        self.upstream.response = classic()
        self.upstream.status = 200
        self.upstream.payload = None

    def request(self, method="GET", path="/api/config", body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.gateway.server_port, timeout=5)
        if body is not None and not isinstance(body, (str, bytes)):
            body = json.dumps(body)
        conn.request(method, path, body=body, headers=headers or {})
        response = conn.getresponse()
        result = response.status, dict(response.getheaders()), response.read()
        conn.close()
        return result

    def post(self, body=None, headers=None):
        fields = {"Content-Type": "application/json", **(headers or {})}
        status, _, raw = self.request("POST", "/api/complete", body or {"prompt": "Once"}, fields)
        return status, json.loads(raw)

    def test_classic_trace_and_request_contract(self):
        status, data = self.post({"prompt": "Once", "max_tokens": 12, "temperature": 0.5, "seed": 7})
        self.assertEqual(status, 200)
        self.assertEqual(data["text"], " hello world")
        self.assertEqual("".join(t["text"] for t in data["tokens"]), data["text"])
        self.assertEqual(data["tokens"][0]["alternatives"][0]["text"], " hello")
        self.assertEqual(data["source"], "live")
        self.assertEqual(data["seed"], 7)
        self.assertEqual(self.upstream.request_path, "/v1/completions")
        self.assertEqual(self.upstream.authorization, "Bearer test-key")
        self.assertEqual(self.upstream.payload, {
            "prompt": "Once", "max_tokens": 12, "temperature": 0.5, "seed": 7,
            "model": "stub", "logprobs": 5, "stream": False, "echo": False})

    def test_llama_content_format_with_utf8(self):
        token = {"token": "你好", "bytes": list("你好".encode("utf-8")), "logprob": -0.2}
        item = {**token, "top_logprobs": [token]}
        self.upstream.response = {"choices": [{"text": "你好", "finish_reason": "stop",
                                               "logprobs": {"content": [item]}}]}
        status, data = self.post()
        self.assertEqual(status, 200)
        self.assertEqual(data["tokens"][0]["text"], "你好")
        self.assertEqual(data["model"], "stub")

    def test_incomplete_utf8_is_rejected(self):
        item = {"token": "x", "bytes": [0xE4, 0xBD], "logprob": -0.2, "top_logprobs": []}
        self.upstream.response = {"choices": [{"text": "x", "logprobs": {"content": [item]}}]}
        self.assertEqual(self.post()[0], 502)

    def test_duplicate_decoded_candidates_keep_best_observed_probability(self):
        item = {"token": "hello", "logprob": None, "top_logprobs": [
            {"token": "hello", "logprob": -0.8},
            {"token": "hello", "logprob": -0.5},
            {"token": "hello", "logprob": -1.0},
            {"token": "hi", "logprob": -1.2},
            {"token": "", "logprob": None},
        ]}
        self.upstream.response = {"choices": [{"text": "hello", "logprobs": {"content": [item]}}]}
        status, data = self.post()
        self.assertEqual(status, 200)
        self.assertIsNone(data["tokens"][0]["logprob"])
        self.assertEqual(data["tokens"][0]["alternatives"], [
            {"text": "hello", "logprob": -0.5}, {"text": "hi", "logprob": -1.2}])

    def test_empty_eos_tokens_and_candidates_do_not_become_fork_positions(self):
        probs = self.upstream.response["choices"][0]["logprobs"]
        probs["tokens"].append("")
        probs["token_logprobs"].append(None)
        probs["top_logprobs"].append(None)
        probs["top_logprobs"][0][""] = None
        status, data = self.post()
        self.assertEqual(status, 200)
        self.assertEqual(len(data["tokens"]), 2)
        self.assertTrue(all(item["text"] for item in data["tokens"][0]["alternatives"]))
        self.upstream.response = {"choices": [{"text": "hi", "logprobs": {"content": [
            {"token": "hi", "logprob": -0.4}, {"token": "", "bytes": [], "logprob": None},
        ]}}]}
        status, data = self.post()
        self.assertEqual(status, 200)
        self.assertEqual(data["tokens"], [{"text": "hi", "logprob": -0.4, "alternatives": []}])

    def test_trace_must_reconstruct_text(self):
        self.upstream.response["choices"][0]["text"] += "!"
        status, data = self.post()
        self.assertEqual(status, 502)
        self.assertIn("unsupported token trace", data["error"])

    def test_missing_logprobs_is_not_fabricated(self):
        self.upstream.response["choices"][0]["logprobs"] = None
        self.assertEqual(self.post()[0], 502)

    def test_null_sampled_logprob_and_empty_top_are_preserved(self):
        probs = self.upstream.response["choices"][0]["logprobs"]
        probs["token_logprobs"][0] = None
        probs["top_logprobs"][0] = None
        status, data = self.post()
        self.assertEqual(status, 200)
        self.assertIsNone(data["tokens"][0]["logprob"])
        self.assertEqual(data["tokens"][0]["alternatives"], [])

    def test_invalid_logprobs_rejected(self):
        for bad in (math.nan, math.inf, -1_000_001, 0.5, "-1", True):
            with self.subTest(bad=bad):
                self.upstream.response = classic()
                self.upstream.response["choices"][0]["logprobs"]["token_logprobs"][0] = bad
                self.assertEqual(self.post()[0], 502)

    def test_immediate_eos(self):
        self.upstream.response = {"choices": [{"text": "", "finish_reason": "stop", "logprobs": None}]}
        status, data = self.post()
        self.assertEqual(status, 200)
        self.assertEqual(data["tokens"], [])

    def test_input_limits_and_types(self):
        cases = [{"prompt": ""}, {"prompt": "x" * 16_385}, {"prompt": 12},
                 {"prompt": "x", "max_tokens": 129}, {"prompt": "x", "max_tokens": True},
                 {"prompt": "x", "temperature": math.nan}, {"prompt": "x", "temperature": 2.1},
                 {"prompt": "x", "seed": -1}, {"prompt": "x", "seed": 2**31},
                 {"prompt": "x", "seed": 1.2}, ["not", "an", "object"]]
        for body in cases:
            with self.subTest(body=str(body)[:70]):
                self.assertEqual(self.post(body)[0], 400)
        self.assertIsNone(self.upstream.payload)

    def test_invalid_and_oversized_json(self):
        self.assertEqual(self.post("{")[0], 400)
        self.assertEqual(self.post("x" * 65_537)[0], 413)

    def test_origin_and_host_protection(self):
        for headers in ({"Host": "attacker.test"}, {"Origin": "https://attacker.test"},
                        {"Origin": "null"}, {"Sec-Fetch-Site": "cross-site"}):
            with self.subTest(headers=headers):
                self.assertEqual(self.post(headers=headers)[0], 403)
        self.assertIsNone(self.upstream.payload)
        allowed = {"Origin": f"http://127.0.0.1:{self.gateway.server_port}"}
        self.assertEqual(self.post(headers=allowed)[0], 200)

    def test_content_type_required(self):
        self.assertEqual(self.post(headers={"Content-Type": "text/plain"})[0], 415)

    def test_config_omits_credentials_and_url(self):
        status, _, raw = self.request()
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(raw), {"live": True, "model": "stub", "provider": "completions"})

    def test_static_root_and_head(self):
        status, _, raw = self.request(path="/")
        self.assertEqual(status, 200)
        self.assertIn(b"Forklight", raw)
        status, headers, raw = self.request(path="/app.js")
        self.assertEqual(headers["Content-Type"], "text/javascript")
        self.assertEqual(status, 200)
        status, headers, raw = self.request("HEAD", "/")
        self.assertEqual(status, 200)
        self.assertEqual(raw, b"")
        self.assertGreater(int(headers["Content-Length"]), 0)

    def test_traversal_and_hidden_files(self):
        for path in ("/../private.txt", "/%2e%2e/private.txt", "/%2e%2e%5cprivate.txt",
                     "/.hidden", "/server.py", "/missing", "/%00"):
            with self.subTest(path=path):
                status, _, raw = self.request(path=path)
                self.assertEqual(status, 404)
                self.assertNotIn(b"secret", raw)

    def test_upstream_errors_do_not_leak_details(self):
        for status in (401, 403, 429, 500, 302):
            with self.subTest(status=status):
                self.upstream.status = status
                self.upstream.response = b"private diagnostics: secret key"
                code, data = self.post()
                self.assertEqual(code, 502)
                self.assertNotIn("private", data["error"])
                self.assertNotIn("secret", data["error"])

    def test_bad_upstream_json(self):
        self.upstream.response = b"not json"
        self.assertEqual(self.post()[0], 502)

    def test_response_size_limit(self):
        self.upstream.response = b" " * (server.MAX_RESPONSE + 1)
        status, data = self.post()
        self.assertEqual(status, 502)
        self.assertIn("4 MiB", data["error"])


class ConfigurationTests(unittest.TestCase):
    def test_demo_needs_no_configuration(self):
        with patch.dict("os.environ", {}, clear=True):
            self.assertEqual(server.Config.from_env(), server.Config())
        with self.assertRaises(server.RequestError) as caught:
            server.complete(server.Config(), {"prompt": "Once"})
        self.assertEqual(caught.exception.status, 503)

    def test_only_trusted_http_base_url(self):
        for url in ("file:///etc/passwd", "ftp://localhost", "http://key:secret@localhost",
                    "http://localhost?key=secret", "http://localhost#fragment"):
            with self.subTest(url=url), patch.dict("os.environ", {"FORKLIGHT_BASE_URL": url}):
                with self.assertRaises(ValueError):
                    server.Config.from_env()


class TraceLimitsTests(unittest.TestCase):
    def test_emoji_limits_count_utf16_units(self):
        self.assertTrue(server.short_text("😀" * 4096, 8192))
        self.assertFalse(server.short_text("😀" * 4097, 8192))
        with self.assertRaises(ValueError):
            server.token_text({"token": "\ud800"})

    def test_trace_limits_match_browser_engine(self):
        for field, bad in (("model", "x" * 257), ("model", "")):
            data = classic()
            data[field] = bad
            with self.subTest(field=field, size=len(bad)), self.assertRaises(server.RequestError):
                server.normalize_response(data, 42, "stub")
        for reason in (42, "x" * 65):
            data = classic()
            data["choices"][0]["finish_reason"] = reason
            with self.subTest(reason=reason), self.assertRaises(server.RequestError):
                server.normalize_response(data, 42, "stub")
        data = classic()
        data["choices"][0]["text"] = "x" * 8193
        data["choices"][0]["logprobs"] = {"tokens": ["x" * 8193],
                                         "token_logprobs": [-0.1], "top_logprobs": [None]}
        with self.assertRaises(server.RequestError):
            server.normalize_response(data, 42, "stub")
        data["choices"][0]["text"] = "x" * 2049
        data["choices"][0]["logprobs"] = {"tokens": ["x"] * 2049,
                                         "token_logprobs": [-0.1] * 2049,
                                         "top_logprobs": [None] * 2049}
        with self.assertRaises(server.RequestError):
            server.normalize_response(data, 42, "stub")


if __name__ == "__main__":
    unittest.main()
