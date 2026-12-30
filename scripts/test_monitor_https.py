import contextlib
import io
import json
import socket
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch

import monitor_https as monitor


class MonitorTests(unittest.TestCase):
    def test_stalled_tls_never_counts_as_http(self):
        # A loopback listener accepts TCP but never answers the TLS handshake.
        with socket.socket() as server:
            server.bind(("127.0.0.1", 0))
            server.listen()
            port = server.getsockname()[1]
            with patch.object(monitor, "ORIGIN", f"https://127.0.0.1:{port}"), \
                    patch.object(monitor, "TIMEOUT", 1), \
                    patch.dict("os.environ", {"NO_PROXY": "127.0.0.1", "no_proxy": "127.0.0.1"}):
                result, = monitor.sample({"/api/version": "local"}, 1)
            self.assertEqual((result["http"], result["curl"], result["phase"]), (0, 28, "tls"))

    def test_timeout_before_and_after_response_headers(self):
        for timings, phase in (("0 0 0 0 0 10", "dns_or_connect"),
                               ("1 0 0 0 0 10", "tcp"), ("1 2 0 0 0 10", "tls"),
                               ("1 2 3 3 0 10", "response_headers"),
                               ("0 0 0 0.01 0 10", "response_headers"),
                               ("0.294 0.544 0 10 10 10", "tls")):
            with self.subTest(phase=phase):
                result = {}
                monitor.classify(result, "28 000 0 0 " + timings, None)
                self.assertEqual(result["phase"], phase)
                self.assertEqual(result["elapsed_ms"]["total"], 10000)

    def test_no_retry_for_certificate_http_or_invalid_results(self):
        for code, status, body in [(60, 0, b""), (0, 503, b"private error"),
                                   (0, 200, b"invalid"), (0, 200, b'{"status":"ok","redis":"down"}'),
                                   (28, 502, b"partial response")]:
            with self.subTest(code=code, status=status):
                record = {"path":"/api/ready"}
                with patch("pathlib.Path.read_bytes", return_value=body):
                    monitor.classify(record, f"{code} {status} 0 1 1 2 3 3 4 5", monitor.Path("."))
                with patch.object(monitor, "sample", return_value=[record]) as run, \
                        contextlib.redirect_stdout(io.StringIO()) as log:
                    self.assertEqual(list(monitor.check()), ["failed"])
                run.assert_called_once()
                self.assertNotIn("private error", log.getvalue())

    def test_timeout_is_retained_and_only_failed_url_retried(self):
        # Real loopback sockets. The origin returns HTTP 200 and advertises
        # a complete response, then stalls halfway through the first body.
        calls = []
        release = threading.Event()

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args):
                pass

            def do_GET(self):
                calls.append(self.path)
                body = {
                    "/": b"<html>private body</html>",
                    "/api/version": json.dumps({"commit": "a" * 40}).encode(),
                    "/api/ready": b'{"status":"ok","redis":"up","postgres":"up"}',
                }[self.path]
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                if self.path == "/" and calls.count("/") == 1:
                    self.wfile.write(body[:6])
                    release.wait(5)
                    return
                self.wfile.write(body)

        with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                with patch.object(monitor, "ORIGIN", f"http://127.0.0.1:{server.server_port}"), \
                        patch.object(monitor, "TIMEOUT", 1), patch("sys.argv", ["monitor_https"]), \
                        patch.dict("os.environ", {"NO_PROXY":"127.0.0.1", "no_proxy":"127.0.0.1"}), \
                        contextlib.redirect_stdout(io.StringIO()) as log:
                    self.assertEqual(monitor.main(), 2)
            finally:
                release.set()
                server.shutdown()
                thread.join()
        self.assertCountEqual(calls, ["/", "/", "/api/ready", "/api/version"])
        self.assertNotIn("private body", log.getvalue())
        records = list(map(json.loads, log.getvalue().splitlines()))
        self.assertEqual(records[-1], {"ok": 2, "failed": 0, "recovered": 1})
        self.assertEqual([r["connections"] for r in records[:-1]], [1, 0, 0, 1])
        first, second = [r for r in records if r.get("path") == "/"]
        self.assertEqual((first["http"], first["curl"], first["phase"]), (200, 28, "response_body"))
        self.assertEqual(first["id"][:-1], second["id"][:-1])
        self.assertEqual(second["outcome"], "ok")

    def test_persistent_failure_stops_at_two_attempts(self):
        def sample(traces, attempt):
            return [dict(path=p, outcome="transport" if p == "/api/version" else "ok",
                         http=0, curl=28) for p in traces]

        with patch.object(monitor, "sample", side_effect=sample) as probe, \
                patch.object(monitor.time, "sleep"), patch("sys.argv", ["monitor_https"]), \
                contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(monitor.main(), 1)
        self.assertEqual(probe.call_count, 2)
        self.assertEqual(list(probe.call_args.args[0]), ["/api/version"])
