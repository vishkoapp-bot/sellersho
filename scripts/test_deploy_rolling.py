import concurrent.futures
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import threading
import time
import unittest
from urllib.request import Request, urlopen

from deploy_rolling import has_upstream_sockets, redirected_edge, wait_for_drain


def available_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class RollingDeployTest(unittest.TestCase):
    def test_only_live_sockets_to_retiring_upstreams_block_replacement(self):
        body = """header
  0: 0100007F:3344 020012AC:1F90 06
  1: 0100007F:3345 030012AC:1F90 01
"""
        target = [("172.18.0.2", 8080)]
        self.assertFalse(has_upstream_sockets(body, target))
        self.assertTrue(has_upstream_sockets(body.replace("1F90 06", "1F90 01"), target))
        with self.assertRaises(RuntimeError):
            wait_for_drain(lambda: True, timeout=.03, interval=.01)

    def test_only_expected_upstreams_change(self):
        source = {"apps": {"http": {"grace_period": 0, "servers": {"site": {
            "routes": [{"handle": [{"handler": "reverse_proxy",
                                    "upstreams": [{"dial": "backend:8080"}],
                                    "transport": {"response_header_timeout": 4}},
                                   {"handler": "reverse_proxy", "upstreams": [{"dial": "frontend:80"}]},
                                   {"handler": "static_response", "body": "frontend:80"}]}]}}},
            "tls": {"automation": {"on_demand": {
                "permission": {"endpoint": "http://backend:8080/internal/domains/allow"}}}}}}
        result = redirected_edge(source, "spare-front", "spare-api")
        route = result["apps"]["http"]["servers"]["site"]["routes"][0]["handle"]
        self.assertEqual(route[0]["upstreams"], [{"dial": "spare-api:8080"}])
        self.assertEqual(route[0]["transport"], {"response_header_timeout": 4})
        self.assertEqual(route[1]["upstreams"], [{"dial": "spare-front:80"}])
        self.assertEqual(route[2]["body"], "frontend:80")
        self.assertEqual(result["apps"]["tls"]["automation"]["on_demand"]["permission"]["endpoint"],
                         "http://spare-api:8080/internal/domains/allow")
        self.assertIn('"dial": "frontend:80"', json.dumps(source))
        with self.assertRaises(RuntimeError):
            redirected_edge({"apps": {}}, "spare-front", "spare-api")

    @unittest.skipUnless(os.environ.get("SELLERSHO_TEST_CADDY"), "Set the isolated Caddy executable")
    def test_caddy_keeps_signup_order_and_payment_open_during_cutover(self):
        paths = {"/signup", "/checkout", "/payment/callback"}
        admitted = set()
        committed = []
        all_admitted = threading.Event()
        finish = threading.Event()
        lock = threading.Lock()

        def handler(version):
            class Handler(BaseHTTPRequestHandler):
                def log_message(self, *_):
                    pass

                def reply(self):
                    self.send_response(200)
                    self.end_headers()
                    self.wfile.write(version.encode())

                def do_GET(self):
                    self.reply()

                def do_POST(self):
                    self.rfile.read(int(self.headers["Content-Length"]))
                    with lock:
                        admitted.add(self.path)
                        if admitted == paths:
                            all_admitted.set()
                    if not finish.wait(15):
                        self.send_error(504)
                        return
                    with lock:
                        committed.append(self.path)
                    self.reply()
            return Handler

        old = ThreadingHTTPServer(("127.0.0.1", 0), handler("old"))
        new = ThreadingHTTPServer(("127.0.0.1", 0), handler("new"))
        for server in (old, new):
            threading.Thread(target=server.serve_forever, daemon=True).start()
        public_port, admin_port = available_port(), available_port()
        self.assertNotEqual(public_port, admin_port)
        endpoint = f"http://127.0.0.1:{public_port}"

        def config(upstream):
            return {"admin": {"listen": f"127.0.0.1:{admin_port}", "config": {"persist": False}},
                    "apps": {"http": {"servers": {"web": {
                        "listen": [f"127.0.0.1:{public_port}"],
                        "automatic_https": {"disable": True},
                        "routes": [{"handle": [{"handler": "reverse_proxy", "upstreams": [
                            {"dial": f"127.0.0.1:{upstream.server_port}"}]}]}]}}}}}

        def http(path="/", body=None):
            with urlopen(Request(endpoint + path, data=body), timeout=12) as result:
                return result.read().decode()

        def reload(upstream):
            req = Request(f"http://127.0.0.1:{admin_port}/load",
                          data=json.dumps(config(upstream)).encode(), headers={"Content-Type": "application/json"})
            with urlopen(req, timeout=15) as result:
                self.assertEqual(result.status, 200)

        with tempfile.TemporaryDirectory() as work:
            file = Path(work) / "old.json"
            file.write_text(json.dumps(config(old)), encoding="utf-8")
            caddy = subprocess.Popen([os.environ["SELLERSHO_TEST_CADDY"], "run", "--config", str(file)],
                                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                for retry in range(50):
                    try:
                        self.assertEqual(http(), "old")
                        break
                    except OSError:
                        if retry == 49:
                            raise
                        time.sleep(.1)
                with concurrent.futures.ThreadPoolExecutor(max_workers=4) as executor:
                    posts = {path: executor.submit(http, path, b"synthetic") for path in paths}
                    try:
                        self.assertTrue(all_admitted.wait(5))
                        def switch_and_drain():
                            reload(new)
                            wait_for_drain(lambda: any(not request.done() for request in posts.values()),
                                           quiet=.05, timeout=10, interval=.01)

                        switch = executor.submit(switch_and_drain)
                        for _ in range(100):
                            if http() == "new":
                                break
                            time.sleep(.03)
                        else:
                            self.fail("New requests did not switch while existing requests were open")
                        self.assertFalse(any(post.done() for post in posts.values()))
                        self.assertFalse(switch.done(), "Drain finished while old requests were still open")
                    finally:
                        finish.set()
                    for post in posts.values():
                        self.assertEqual(post.result(timeout=5), "old")
                    switch.result(timeout=5)
                self.assertCountEqual(committed, paths)
                self.assertEqual(http(), "new")
                reload(old)
                self.assertEqual(http(), "old")
            finally:
                caddy.terminate()
                caddy.wait(timeout=10)
                for server in (old, new):
                    server.shutdown()
                    server.server_close()


if __name__ == "__main__":
    unittest.main()
