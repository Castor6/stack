import json
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from update import Updater, check_copy, library, read, save, version

OLD = {"id": "one", "ref": "old", "version": "1.0.0"}
NEW = {"id": "two", "ref": "new", "version": "1.0.1"}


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
        host = self.host = Host(cfg, self.base / "state", self.base / "app")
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
