import json
import io
from contextlib import redirect_stdout
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from update import Updater, check_copy, library, read, save, version

GHCR = "ghcr.io/castor6/stack"
ACR = "registry.example.com/namespace/stack"
OLD = {"id": "one", "ref": GHCR + "@sha256:" + "a" * 64, "version": "1.0.0", "commit": "1" * 40}
NEW = {"id": "two", "ref": GHCR + "@sha256:" + "b" * 64, "version": "1.0.1", "commit": "2" * 40}


def mirrored(image):
    return {**image, "ref": image["ref"].replace(GHCR, ACR)}


class Host(Updater):
    def pull(self):
        return NEW

    def compose(self, image, *args):
        assert args == ("stop", "stack")
        self.events.append("stop-" + image["id"])

    def start(self, image):
        self.events.append("start-" + image["id"])
        if image == NEW and self.damage:
            (self.root / "photos/a").write_bytes(b"xyz")

    def verify_running(self, image):
        self.events.append("verify-" + image["id"])

    def proxy(self, maintenance):
        assert self.marker.exists() == maintenance
        self.events.append("closed" if maintenance else "open")


class Deployment(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        cfg = json.loads(Path(__file__).with_name("settings.example.json").read_text())
        cfg.update(data=str(self.base / "library"), backup=str(self.base / "backups"))
        host = self.host = Host(cfg, self.base / "state", self.base / "app", self.base / "settings.json")
        save(host.config_path, cfg)
        for item in (host.state, host.app, host.root, host.backup, host.root / "db", host.root / "photos"):
            item.mkdir()
        shutil.copy(Path(__file__).with_name("stack.nginx.conf.in"), host.app)
        host.events = []
        host.damage = False
        save(host.current, OLD)
        (host.root / "photos/a").write_bytes(b"abc")
        db = sqlite3.connect(host.root / "db/stack.sqlite")
        db.executescript("""
            CREATE TABLE owner(id,username,password,pin,normalKey,privateKey,protection);
            INSERT INTO owner VALUES(1,'name','pw','pin','normal','private',1);
            CREATE TABLE albums(id,name,note,isPrivate,coverId,sortOrder);
            CREATE TABLE album_items(albumId,photoId,note,position,sortOrder);
            CREATE TABLE photos(id,bytes);
            INSERT INTO photos VALUES('a',3);
            CREATE TABLE trash(photoId);
        """)
        db.close()

    def test_version(self):
        self.assertGreater(version("1.10.0"), version("1.9.9"))
        for value in ("v1.0.1", "2.0.0-beta", "1.00.3", "1.0"):
            with self.assertRaises(RuntimeError):
                version(value)

    def test_switch_identical_image_and_next_tick(self):
        host = self.host
        before = read(host.config_path)
        previous = host.current.read_bytes()
        with patch.object(host, "pull", return_value=mirrored(OLD)) as pull:
            dry = host.switch_channel("acr", dry_run=True)
            self.assertTrue(dry["same_running_image"])
            self.assertFalse(dry["source_changed"])
            self.assertEqual(read(host.config_path), before)
            self.assertFalse(list(host.state.glob("config-before-switch*")))
            result = host.switch_channel("acr")
            pull.assert_called_with(ACR)
            self.assertEqual(read(Path(result["config_backup"])), before)
            self.assertEqual(read(host.config_path), dict(before, repository=ACR))
            self.assertFalse(host.switch_channel("acr")["source_changed"])
            host.run()
            self.assertEqual(host.current.read_bytes(), previous)
            with redirect_stdout(io.StringIO()) as out:
                host.status()
            status = json.loads(out.getvalue())
            self.assertEqual(status["channel"], "acr")
            self.assertEqual(status["deployed"], OLD)
            self.assertTrue(status["running_verified"])
        with patch.object(host, "pull", return_value=OLD):
            self.assertTrue(host.switch_channel("ghcr")["source_changed"])
        self.assertEqual(read(host.config_path), before)
        self.assertFalse(host.snapshots())
        self.assertEqual(set(host.events), {"verify-one", "open"})

    def test_switch_defers_new_release(self):
        host = self.host
        with patch.object(host, "pull", return_value=mirrored(NEW)):
            result = host.switch_channel("acr")
        self.assertTrue(result["source_changed"])
        self.assertFalse(result["same_running_image"])
        self.assertFalse(result["application_updated"])
        self.assertEqual(read(host.current), OLD)
        self.assertEqual(host.events, ["verify-one", "open"])

    def test_switch_rejects_invalid_or_unavailable_target_without_writes(self):
        host = self.host
        original = host.config_path.read_bytes()
        for candidate in [dict(NEW, version="1.0.0"), dict(NEW, version="0.9.1"),
                          dict(OLD, commit="0" * 40), dict(OLD, id="three"),
                          dict(OLD, ref=NEW["ref"]), dict(OLD, ref=GHCR + ":stable")]:
            with patch.object(host, "pull", return_value=mirrored(candidate)), self.assertRaises(RuntimeError):
                host.switch_channel("acr")
        with patch.object(host, "pull", side_effect=RuntimeError("offline")), self.assertRaisesRegex(RuntimeError, "offline"):
            host.switch_channel("acr")
        for state in (host.marker, host.pending):
            state.touch()
            with self.assertRaisesRegex(RuntimeError, "progress"):
                host.switch_channel("acr")
            state.unlink()
        with patch.object(host, "pull", return_value=mirrored(OLD)), \
             patch.object(host, "verify_running", side_effect=RuntimeError("unhealthy")), \
             self.assertRaisesRegex(RuntimeError, "unhealthy"):
            host.switch_channel("acr")
        self.assertEqual(host.config_path.read_bytes(), original)
        self.assertFalse(list(host.state.glob("config-before-switch*")))

    def test_failed_image_cannot_be_reintroduced_via_other_registry(self):
        host = self.host
        save(host.failed, NEW)
        with patch.object(host, "pull", return_value=mirrored(NEW)):
            with self.assertRaisesRegex(RuntimeError, "Rejected"):
                host.switch_channel("acr")
            with self.assertRaisesRegex(RuntimeError, "Rejected"):
                host.run()
        self.assertEqual(read(host.config_path)["repository"], GHCR)

    def test_invalid_channels_and_single_registry_compatibility(self):
        host = self.host
        for repos in [{"acr": ACR}, {"ghcr": GHCR, "acr": GHCR}, {"ghcr": GHCR, "acr": "acr/x:tag"},
                      {"ghcr": GHCR, "acr": "acr/../x"}, {"ghcr": "bad/stack", "acr": ACR}, "invalid"]:
            with self.assertRaisesRegex(RuntimeError, "channels"):
                Host(dict(host.cfg, repositories=repos), host.state, host.app)
        cfg = dict(host.cfg)
        del cfg["repositories"]
        legacy = Host(cfg, host.state, host.app)
        self.assertEqual(legacy.repo, GHCR)
        with self.assertRaisesRegex(RuntimeError, "Unknown channel"):
            legacy.switch_channel("acr")

    def test_pull_resolves_exact_registry_digest_and_checks_source(self):
        info = {"Config": {"Labels": {"org.opencontainers.image." + key: value for key, value in
                [("source", "https://github.com/Castor6/stack"), ("revision", OLD["commit"]),
                 ("version", OLD["version"])]}}, "Architecture": "amd64", "Os": "linux",
                "Id": "sha256:" + "3"*64, "RepoDigests": [OLD["ref"], mirrored(OLD)["ref"], mirrored(NEW)["ref"]]}
        digest = OLD["ref"].split("@")[1]
        with patch("update.shell", side_effect=["Digest: " + digest, json.dumps([info])]):
            self.assertEqual(Updater.pull(self.host, ACR)["ref"], mirrored(OLD)["ref"])
        with patch("update.shell", side_effect=["", json.dumps([info])]), self.assertRaisesRegex(RuntimeError, "ambiguous"):
            Updater.pull(self.host, ACR)
        info["Config"]["Labels"]["org.opencontainers.image.source"] = "unknown"
        with patch("update.shell", side_effect=["", json.dumps([info])]), self.assertRaisesRegex(RuntimeError, "Unexpected"):
            Updater.pull(self.host, ACR)

    def test_missing_mount_is_not_recreated(self):
        (self.host.root / "photos").rename(self.base / "detached")
        with self.assertRaises(RuntimeError):
            library(self.host.root)
        self.assertFalse((self.host.root / "photos").exists())

    def test_changed_original_and_missing_account(self):
        clone = self.base / "copy"
        shutil.copytree(self.host.root, clone)
        (clone / "photos/a").write_bytes(b"xyz")
        with self.assertRaisesRegex(RuntimeError, "Original content"):
            check_copy(self.host.root, clone)
        db = sqlite3.connect(clone / "db/stack.sqlite")
        db.execute("DELETE FROM owner")
        db.commit()
        db.close()
        with self.assertRaisesRegex(RuntimeError, "Owner missing"):
            library(clone)

    def test_failed_backup_prevents_candidate_start(self):
        host = self.host
        with patch.object(host, "snapshot", side_effect=RuntimeError("backup failed")), \
             patch.object(host, "space"), self.assertRaisesRegex(RuntimeError, "backup failed"):
            host.run()
        self.assertEqual(read(host.current), OLD)
        self.assertNotIn("start-two", host.events)
        self.assertIn("start-one", host.events)
        self.assertFalse(host.marker.exists())
        self.assertFalse(host.pending.exists())

    def test_noop_downgrade_or_rejected_digest(self):
        host = self.host
        save(host.current, NEW)
        host.run()
        self.assertEqual(host.events, ["verify-two", "open"])
        for number in ["1.0.1", "2.0.0"]:
            save(host.current, {**OLD, "version": number})
            with self.assertRaisesRegex(RuntimeError, "downgrade"):
                host.run()
        save(host.current, OLD)
        save(host.failed, NEW)
        with self.assertRaisesRegex(RuntimeError, "Rejected"):
            host.run()

    def test_interrupted_update_is_not_repeated(self):
        save(self.host.pending, {"phase": "candidate"})
        with self.assertRaisesRegex(RuntimeError, "Interrupted"):
            self.host.run()
        self.assertEqual(self.host.events, [])

    def test_nginx_scope(self):
        nginx = self.host.nginx()
        self.assertIn("listen 10443 ssl;", nginx)
        self.assertIn("proxy_pass http://127.0.0.1:3210;", nginx)
        self.assertIn("proxy_set_header Cookie $stack_only", nginx)
        self.assertNotIn("@CERT@", nginx)
        self.host.cfg["key"] = "/etc/foo; bad"
        with self.assertRaises(RuntimeError):
            self.host.nginx()

    @unittest.skipUnless(shutil.which("rsync"), "Requires rsync on Linux")
    def test_real_backup_and_incremental_snapshot(self):
        host = self.host
        with patch.object(host, "space"):
            host.run()
        self.assertEqual(read(host.current), NEW)
        self.assertEqual(host.events[-1], "open")
        first = host.snapshots()[0]
        second = host.backup / "9999999999999999999-00000000"
        host.snapshot(second, NEW)
        self.assertTrue((first / "photos/a").samefile(second / "photos/a"))
        self.assertFalse((first / "photos/a").samefile(host.root / "photos/a"))

    @unittest.skipUnless(shutil.which("rsync"), "Requires rsync on Linux")
    def test_real_failure_rollback_and_recovery_stop(self):
        host = self.host
        host.damage = True
        with patch.object(host, "space"), self.assertRaisesRegex(RuntimeError, "content changed"):
            host.run()
        self.assertEqual(read(host.current), OLD)
        self.assertEqual(read(host.failed), NEW)
        self.assertFalse(host.pending.exists())
        self.assertEqual((host.root / "photos/a").read_bytes(), b"abc")
        self.assertEqual(host.events[-3:], ["stop-two", "start-one", "open"])
        host.failed.unlink()
        with patch.object(host, "space"), patch.object(host, "restore", side_effect=RuntimeError("failed recovery")), \
             self.assertRaisesRegex(RuntimeError, "failed recovery"):
            host.run()
        self.assertTrue(host.pending.exists())
        self.assertTrue(host.marker.exists())
        host.rollback(read(host.pending))
        self.assertFalse(host.marker.exists())
        self.assertEqual((host.root / "photos/a").read_bytes(), b"abc")
