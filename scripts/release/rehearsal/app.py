import json
import os
import re
import subprocess
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import Request, urlopen


GATEWAY = len(sys.argv) > 1 and sys.argv[1] == "--gateway"
VERSION = os.environ.get("RELEASE_COMMIT", "synthetic-old")


def sql(statement):
    result = subprocess.run(["psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-c", statement],
                            text=True, capture_output=True, timeout=12)
    if result.returncode:
        raise RuntimeError("isolated database operation failed")
    return result.stdout.strip()


def literal(value):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", value):
        raise ValueError("invalid synthetic identifier")
    return "'" + value + "'"


def prepare():
    sql("CREATE TABLE IF NOT EXISTS signup_requests (request_id text PRIMARY KEY, user_id text NOT NULL);")
    sql("CREATE TABLE IF NOT EXISTS checkout_requests (request_id text PRIMARY KEY, order_id text NOT NULL, "
        "provider_token text NOT NULL DEFAULT '', paid boolean NOT NULL DEFAULT false);")
    sql("CREATE TABLE IF NOT EXISTS payment_events (event_id text PRIMARY KEY, order_id text NOT NULL);")
    sql("CREATE TABLE IF NOT EXISTS provider_calls (request_id text PRIMARY KEY, token text NOT NULL);")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, code, body):
        payload = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def body(self):
        count = int(self.headers.get("Content-Length", "0"))
        if count < 1 or count > 4096:
            raise ValueError("invalid test payload size")
        return json.loads(self.rfile.read(count))

    def do_GET(self):
        if self.path == "/api/version":
            return self.reply(200, {"commit": VERSION, "routesHash": "synthetic-contract-v1"})
        if self.path == "/api/ready":
            if not GATEWAY and os.environ.get("READY", "1") != "1":
                return self.reply(503, {"status": "degraded"})
            try:
                sql("SELECT 1")
                return self.reply(200, {"status": "ok", "postgres": "up", "redis": "up"})
            except Exception:
                return self.reply(503, {"status": "degraded"})
        if self.path == "/api/health":
            if not GATEWAY and os.environ.get("FAIL_HEALTH", "0") == "1":
                return self.reply(503, {"status": "degraded"})
            return self.reply(200, {"status": "ok", "postgres": "up", "redis": "up"})
        if self.path == "/api/counts":
            try:
                values = sql("SELECT (SELECT count(*) FROM signup_requests)||':'||"
                             "(SELECT count(*) FROM checkout_requests)||':'||"
                             "(SELECT count(*) FROM payment_events)||':'||"
                             "(SELECT count(*) FROM provider_calls)||':'||"
                             "(SELECT count(*) FROM checkout_requests WHERE paid);")
                return self.reply(200, {"counts": values})
            except Exception:
                return self.reply(500, {"error": "fixture query failed"})
        return self.reply(404, {"error": "not found"})

    def do_POST(self):
        try:
            data = self.body()
            delay = data.get("delay_ms", 0)
            if type(delay) is not int or delay < 0 or delay > 12000:
                raise ValueError("invalid delay")
            if delay:
                time.sleep(delay / 1000)
            if GATEWAY and self.path == "/charge":
                request_id = literal(data["request_id"])
                token = literal("fake-" + data["request_id"])
                sql("INSERT INTO provider_calls(request_id,token) VALUES(" + request_id + "," + token + ") "
                    "ON CONFLICT(request_id) DO NOTHING;")
                return self.reply(200, {"token": "fake-" + data["request_id"]})
            if GATEWAY:
                return self.reply(404, {"error": "not found"})
            if self.path == "/api/signup":
                request_id, user_id = literal(data["request_id"]), literal(data["user_id"])
                sql("INSERT INTO signup_requests(request_id,user_id) VALUES(" + request_id + "," + user_id + ") "
                    "ON CONFLICT(request_id) DO NOTHING;")
                return self.reply(200, {"release": VERSION, "request_id": data["request_id"]})
            if self.path == "/api/checkout":
                request_id, order_id = literal(data["request_id"]), literal(data["order_id"])
                inserted = sql("INSERT INTO checkout_requests(request_id,order_id) VALUES(" + request_id + "," + order_id + ") "
                               "ON CONFLICT(request_id) DO NOTHING RETURNING request_id;")
                if inserted:
                    provider_request = Request("http://fake-gateway:8082/charge",
                        data=json.dumps({"request_id": data["request_id"]}).encode(),
                        headers={"Content-Type": "application/json"}, method="POST")
                    with urlopen(provider_request, timeout=5) as response:
                        token = json.load(response)["token"]
                    sql("UPDATE checkout_requests SET provider_token=" + literal(token) + " WHERE request_id=" + request_id + ";")
                return self.reply(200, {"release": VERSION, "request_id": data["request_id"]})
            if self.path == "/api/payment/callback":
                event_id, order_id = literal(data["event_id"]), literal(data["order_id"])
                inserted = sql("INSERT INTO payment_events(event_id,order_id) VALUES(" + event_id + "," + order_id + ") "
                               "ON CONFLICT(event_id) DO NOTHING RETURNING event_id;")
                if inserted:
                    sql("UPDATE checkout_requests SET paid=true WHERE order_id=" + order_id + ";")
                return self.reply(200, {"release": VERSION, "event_id": data["event_id"]})
        except Exception:
            return self.reply(400, {"error": "synthetic request failed"})
        return self.reply(404, {"error": "not found"})


prepare()
port = 8082 if GATEWAY else 8080
ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
