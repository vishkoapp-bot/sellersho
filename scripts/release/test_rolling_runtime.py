import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from rolling_runtime import active_container, candidate_compose, publish_dist, restore_dist, route_backend


class RollingRuntimeTests(unittest.TestCase):
    def test_route_backend_changes_every_proxy_and_upstream_reference(self):
        source = """upstream sellersho_backend {\n    server backend:8080;\n}\nlocation /api/ {\n    proxy_pass http://backend:8080/api/;\n}\n"""
        updated, count = route_backend(source, "drup_backend_candidate_012345abcdef")
        self.assertEqual(count, 2)
        self.assertNotIn("backend:8080", updated)
        self.assertEqual(updated.count("drup_backend_candidate_012345abcdef:8080"), 2)

    def test_active_container_reads_legacy_and_rolling_routes(self):
        self.assertEqual(active_container("proxy_pass http://backend:8080/api/;"), "drup_backend")
        self.assertEqual(active_container(
            "proxy_pass http://drup_backend_candidate_012345abcdef:8080/api/;"),
            "drup_backend_candidate_012345abcdef")

    def test_route_backend_refuses_unsupported_config_and_identity(self):
        with self.assertRaises(ValueError):
            route_backend("server 127.0.0.1:8080;", "drup_backend_candidate_012345abcdef")
        with self.assertRaises(ValueError):
            route_backend("server backend:8080;", "drup_backend_candidate_latest")

    def test_candidate_uses_release_binary_and_loopback_ephemeral_port(self):
        merged = {"services": {"backend": {
            "build": {"context": "/opt/drup/backend"},
            "container_name": "drup_backend",
            "depends_on": {"postgres": {"condition": "service_healthy"}},
            "ports": ["127.0.0.1:8080:8080", "127.0.0.1:9090:9090"],
            "volumes": [{"type": "bind", "source": "/opt/drup/backend/bin/server-linux",
                         "target": "/app/server", "read_only": True}],
            "environment": {"APP_ENV": "production", "JWT_SECRET": "synthetic-test-only"},
        }}}
        overlay = candidate_compose(
            merged, candidate_name="drup_backend_candidate_012345abcdef",
            image="sellersho-backend:test", binary_path="/opt/drup/releases/test/backend/bin/server-linux",
            host_port=58201,
        )
        service = overlay["services"]["drup_backend_candidate_012345abcdef"]
        self.assertNotIn("build", service)
        self.assertNotIn("depends_on", service)
        self.assertEqual(service["ports"], ["127.0.0.1:58201:8080"])
        self.assertEqual(service["volumes"][0]["source"],
                         "/opt/drup/releases/test/backend/bin/server-linux")
        self.assertEqual(merged["services"]["backend"]["container_name"], "drup_backend")

    def test_candidate_fails_closed_without_binary_bind_mount(self):
        with self.assertRaises(ValueError):
            candidate_compose({"services": {"backend": {"volumes": []}}},
                              candidate_name="drup_backend_candidate_012345abcdef",
                              image="backend:test", binary_path="/release/server", host_port=58201)

    def test_static_publish_and_rollback_preserve_both_asset_sets(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            old, new, live, backup = (root / name for name in ("old", "new", "live", "backup"))
            (old / "assets").mkdir(parents=True)
            (new / "assets").mkdir(parents=True)
            live.mkdir()
            (old / "index.html").write_text("old page", encoding="utf-8")
            (old / "assets" / "old.js").write_text("old asset", encoding="utf-8")
            (new / "index.html").write_text("new page", encoding="utf-8")
            (new / "assets" / "new.js").write_text("new asset", encoding="utf-8")
            (live / "index.html").write_text("old page", encoding="utf-8")
            (live / "assets").mkdir()
            (live / "assets" / "old.js").write_text("old asset", encoding="utf-8")
            publish_dist(new, live, backup)
            self.assertEqual((live / "index.html").read_text(encoding="utf-8"), "new page")
            self.assertTrue((live / "assets" / "old.js").is_file())
            self.assertTrue((live / "assets" / "new.js").is_file())
            restore_dist(backup, live)
            self.assertEqual((live / "index.html").read_text(encoding="utf-8"), "old page")
            self.assertTrue((live / "assets" / "new.js").is_file())


if __name__ == "__main__":
    unittest.main()
