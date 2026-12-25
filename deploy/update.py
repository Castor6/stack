"""Host-side release installer for a single Stack library on Linux."""
import argparse
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import time
import urllib.request
import uuid

APP = Path("/opt/stack")
STATE = Path("/var/lib/stack-update")
SETTINGS = Path("/etc/stack/settings.json")
SOURCE = "https://github.com/Castor6/stack"
REPOSITORY = re.compile(r"[a-z0-9][a-z0-9.-]*(?::[0-9]+)?(?:/[a-z0-9]+(?:[._-]+[a-z0-9]+)*)+")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def shell(*args, env=None, timeout=600):
    result = subprocess.run(args, text=True, stdout=subprocess.PIPE, check=True,
                            env=env, timeout=timeout)
    return result.stdout.strip()


def save(path, value):
    temp = path.with_suffix(".tmp")
    with temp.open("w") as file:
        json.dump(value, file, sort_keys=True)
        file.flush()
        os.fsync(file.fileno())
    temp.replace(path)
    if os.name == "posix":
        fd = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def read(path):
    return json.loads(path.read_text())


def version(text):
    require(re.fullmatch(r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)", text),
            "Expected a stable release")
    return tuple(map(int, text.split(".")))


def image_digest(image):
    repo, sep, digest = image["ref"].partition("@")
    require(sep and REPOSITORY.fullmatch(repo) and DIGEST.fullmatch(digest), "Invalid image reference")
    return digest


def same_image(current, target):
    """Registry names may change, but every immutable identity field must agree."""
    same = image_digest(current) == image_digest(target)
    require(same == (current["id"] == target["id"]), "Image ID and manifest disagree")
    if same:
        require((current["version"], current["commit"]) == (target["version"], target["commit"]),
                "Image metadata changed")
    return same


def library(root):
    """Check a stopped or gated library without creating or migrating it."""
    file = root / "db/stack.sqlite"
    photos = root / "photos"
    for item in (root, file.parent, photos):
        require(item.is_dir() and not item.is_symlink(), "Invalid library directory")
    require(file.is_file() and not file.is_symlink(), "Database missing")
    db = sqlite3.connect(file.as_uri() + "?mode=ro", uri=True, timeout=5)
    try:
        require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "SQLite check failed")
        require(not db.execute("PRAGMA foreign_key_check").fetchone(), "Broken references")
        owner = db.execute("SELECT username,password,pin,normalKey,privateKey,protection FROM owner WHERE id=1").fetchone()
        require(owner, "Owner missing")
        active = {}
        for name, size, expiring in db.execute("""
            SELECT p.id,p.bytes,EXISTS(SELECT 1 FROM trash t WHERE t.photoId=p.id)
            FROM photos p"""):
            require(re.fullmatch(r"[a-zA-Z0-9_-]+", name), "Invalid original name")
            original = photos / name
            require(original.is_file() and not original.is_symlink()
                    and original.stat().st_size == size, "Original missing or truncated")
            if not expiring:
                active[name] = size
        # Only active records are invariant. Startup may sweep expired trash.
        albums = list(db.execute("SELECT id,name,note,isPrivate,coverId,sortOrder FROM albums ORDER BY id"))
        items = list(db.execute("SELECT albumId,photoId,note,position,sortOrder FROM album_items ORDER BY albumId,photoId"))
        return owner, albums, items, active
    finally:
        db.close()


def check_copy(live, backup):
    expected = library(backup)
    require(library(live) == expected, "Library metadata changed")
    ids = sorted(expected[-1])
    for key in set(ids[:2] + ids[-2:] + ids[len(ids)//2:len(ids)//2+1]):
        def digest(folder):
            with (folder / "photos" / key).open("rb") as source:
                return hashlib.file_digest(source, "sha256").digest()
        require(digest(live) == digest(backup), "Original content changed")


class Updater:
    def __init__(self, cfg, state=STATE, app=APP, config_path=None):
        self.cfg, self.state, self.app, self.config_path = cfg, state, app, config_path
        self.root, self.backup = Path(cfg["data"]), Path(cfg["backup"])
        self.repo = cfg["repository"]
        self.repositories = cfg.get("repositories", {})
        require(isinstance(self.repo, str) and REPOSITORY.fullmatch(self.repo), "Bad registry")
        require(isinstance(self.repositories, dict), "Invalid channels")
        if self.repositories:
            require(set(self.repositories) == {"acr", "ghcr"}
                    and all(isinstance(r, str) and REPOSITORY.fullmatch(r) for r in self.repositories.values())
                    and len(set(self.repositories.values())) == 2
                    and self.repo in self.repositories.values(), "Invalid channels")
        require(1 <= cfg["keep"] <= 20 and min(cfg["uid"], cfg["gid"]) > 0, "Invalid settings")
        for p in (self.root, self.backup, state, app):
            require(p.is_absolute() and p == p.resolve() and len(p.parts) >= 3, "Unsafe host path")
        paths = (self.root, self.backup, state, app)
        require(len(set(paths)) == 4 and all(not a.is_relative_to(b) for a in paths for b in paths if a != b),
                "Host directories must be separate")
        self.pending, self.current = state / "pending.json", state / "current.json"
        self.failed, self.marker = state / "failed.json", state / "maintenance"
        self.ip = str(ipaddress.IPv4Address(cfg["ip"]))
        require(0 < cfg["public_port"] < 65536 and 0 < cfg["port"] < 65536
                and cfg["port"] != cfg["public_port"], "Invalid ports")

    def nginx(self):
        template = (self.app / "stack.nginx.conf.in").read_text()
        for key in ("ip", "public_port", "port", "cert", "key"):
            value = str(self.cfg[key])
            require(re.fullmatch(r"[/a-zA-Z0-9._-]+", value), "Invalid Nginx parameter")
            template = template.replace("@" + key.upper() + "@", value)
        return template

    def compose(self, image, *args):
        env = dict(os.environ, STACK_DB_DIR=str(self.root / "db"),
                   STACK_PHOTO_DIR=str(self.root / "photos"), STACK_UID=str(self.cfg["uid"]),
                   STACK_GID=str(self.cfg["gid"]), STACK_PORT=str(self.cfg["port"]),
                   STACK_IMAGE=image["ref"])
        return shell("docker", "compose", "--env-file", "/dev/null", "-p", "stack",
                     "-f", self.app / "compose.yaml", *args, env=env)

    def pull(self, repository=None):
        repository = repository or self.repo
        require(repository == self.repo or repository in self.repositories.values(), "Unknown repository")
        tag = repository + ":stable"
        result = shell("docker", "pull", tag, timeout=1200)
        info = json.loads(shell("docker", "image", "inspect", tag))[0]
        labels = info["Config"]["Labels"]
        require(info["Os"] == "linux" and info["Architecture"] == "amd64"
                and labels["org.opencontainers.image.source"] == SOURCE, "Unexpected image")
        commit = labels["org.opencontainers.image.revision"]
        number = labels["org.opencontainers.image.version"]
        version(number)
        require(re.fullmatch("[a-f0-9]{40}", commit), "Invalid revision")
        require(DIGEST.fullmatch(info["Id"]), "Invalid Docker image ID")
        refs = {r for r in info["RepoDigests"] if r.startswith(repository + "@")}
        remote_digest = re.search(r"^Digest: (sha256:[0-9a-f]{64})$", result, re.M)
        if remote_digest:
            refs &= {repository + "@" + remote_digest[1]}
        require(len(refs) == 1, "Missing or ambiguous repository digest")
        ref = refs.pop()
        image_digest({"ref": ref})
        return dict(ref=ref, id=info["Id"], version=number, commit=commit)

    def check_candidate(self, previous, candidate):
        if same_image(previous, candidate):
            return True
        require(version(candidate["version"]) > version(previous["version"]), "Refusing downgrade or replacement")
        if self.failed.exists():
            failed = read(self.failed)
            require(image_digest(failed) != image_digest(candidate) and failed["id"] != candidate["id"],
                    "Rejected candidate")
        return False

    def channel(self):
        return next((key for key, value in self.repositories.items() if value == self.repo), "custom")

    def status(self):
        image = read(self.current)
        result = dict(channel=self.channel(), repository=self.repo, channels=sorted(self.repositories),
                      deployed=image, maintenance=self.marker.exists(), pending=self.pending.exists(),
                      last_failed=read(self.failed) if self.failed.exists() else None)
        try:
            self.verify_running(image)
            self.proxy(result["maintenance"])
        except Exception:
            print(json.dumps(dict(result, running_verified=False)))
            raise
        print(json.dumps(dict(result, running_verified=True)))

    def switch_channel(self, channel, dry_run=False):
        require(channel in self.repositories, "Unknown channel")
        require(not self.pending.exists() and not self.marker.exists(), "Deployment in progress")
        require(self.config_path and self.config_path.is_file() and not self.config_path.is_symlink(),
                "Missing or unsafe configuration")
        previous = read(self.current)
        target = self.repositories[channel]
        candidate = self.pull(target)
        self.verify_running(previous)
        self.proxy(False)
        same = self.check_candidate(previous, candidate)
        changed = target != self.repo and not dry_run
        result = dict(previous_channel=self.channel(), target_channel=channel, same_running_image=same,
                      version=candidate["version"], digest=image_digest(candidate), dry_run=dry_run,
                      source_changed=changed, application_updated=False)
        if changed:
            require(read(self.config_path) == self.cfg and read(self.current) == previous
                    and not self.pending.exists() and not self.marker.exists(), "State changed during switch")
            backup = self.state / ("config-before-switch-" + str(time.time_ns()) + ".json")
            save(backup, self.cfg)
            updated = dict(self.cfg, repository=target)
            save(self.config_path, updated)
            self.cfg, self.repo = updated, target
            result["config_backup"] = str(backup)
        return result

    def verify_running(self, image):
        container = self.compose(image, "ps", "-q", "stack")
        require(container, "Stack is not running")
        info = json.loads(shell("docker", "inspect", "--type", "container", container))[0]
        require(info["Image"] == image["id"], "Container image drift")
        mounts = {v["Destination"]: v["Source"] for v in info["Mounts"]}
        for key in ("db", "photos"):
            require(mounts.get("/data/" + key) == str(self.root / key), "Wrong mount")
        base = "http://127.0.0.1:" + str(self.cfg["port"])
        client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with client.open(base + "/health", timeout=8) as result:
            require(json.load(result) == {"ok": True}, "Health check failed")
        with client.open(base + "/", timeout=8) as result:
            require(b'id="app"' in result.read(65536), "Missing frontend")

    def proxy(self, maintenance):
        address = self.ip + ":" + str(self.cfg["public_port"])
        response = shell("curl", "-sS", "-i", "--max-time", "10", "--noproxy", "*",
                         "--cacert", self.cfg["ca"], "--connect-to",
                         address + ":127.0.0.1:" + str(self.cfg["public_port"]),
                         "https://" + address + "/health")
        header, _, body = response.partition("\n\n")
        if maintenance:
            require(" 503 " in header and "x-stack-maintenance: 1" in header.lower(), "Maintenance gate failed")
        else:
            require(" 200 " in header and "x-stack-service: stack" in header.lower()
                    and json.loads(body) == {"ok": True}, "HTTPS check failed")

    def start(self, image):
        self.compose(image, "up", "-d", "--no-build", "--force-recreate", "--wait",
                     "--wait-timeout", "180", "stack")
        self.verify_running(image)

    def bootstrap(self, image):
        """Provision a fresh owner without writing credentials to Cloud Assistant logs."""
        for directory in ("db", "photos"):
            path = self.root / directory
            require(path.is_dir() and not path.is_symlink() and not any(path.iterdir()),
                    "Bootstrap requires two empty data directories")
        destination = self.state / "initial-password"
        require(not destination.exists(), "Initial credential already exists")
        script = """
          import { openDatabase } from './dist/server/store.js'
          import { initialize } from './dist/server/auth.js'
          const db = openDatabase(process.env.STACK_DB_DIR)
          try {
            const value = await initialize(db)
            if (!value) throw new Error('Unexpected existing owner')
            process.stdout.write(value)
          } finally { db.close() }
        """
        secret = self.compose(image, "run", "--no-deps", "--rm", "-T", "stack",
                              "node", "--input-type=module", "-e", script)
        require(re.fullmatch(r"[a-zA-Z0-9_-]{24}", secret), "Unexpected bootstrap output")
        with destination.open("x") as out:
            out.write(secret + "\n")

    def remove_used_password(self):
        path = self.state / "initial-password"
        if not path.exists():
            return
        db = sqlite3.connect((self.root / "db/stack.sqlite").as_uri() + "?mode=ro", uri=True)
        try:
            if db.execute("SELECT initial FROM owner WHERE id=1").fetchone() == (0,):
                path.unlink()
        finally:
            db.close()

    def snapshots(self):
        return sorted(p for p in self.backup.iterdir() if re.fullmatch(r"\d{19}-[0-9a-f]{8}", p.name)
                      and p.is_dir() and not p.is_symlink() and (p / "image.json").is_file())

    def snapshot(self, folder, image):
        library(self.root)
        previous = self.snapshots()
        folder.mkdir(mode=0o700)
        shell("rsync", "-a", str(self.root / "db"), folder, timeout=1200)
        link = ["--link-dest=" + str(previous[-1] / "photos")] if previous else []
        shell("rsync", "-a", *link, str(self.root / "photos") + "/", folder / "photos", timeout=1200)
        check_copy(self.root, folder)
        save(folder / "image.json", image)

    def space(self):
        previous = self.snapshots()
        last = previous[-1] / "photos" if previous else None
        db = sum(p.stat().st_size for p in (self.root / "db").iterdir())
        photos = sum(p.stat().st_size for p in (self.root / "photos").iterdir()
                     if not last or not (last / p.name).is_file())
        require(shutil.disk_usage(self.backup).free > db * 2 + photos + 3 * 1024**3,
                "Insufficient backup space")
        require(shutil.disk_usage(self.root).free > db + 2 * 1024**3, "Data disk almost full")

    def restore(self, folder):
        library(folder)
        # Only write inside verified data directories. Keep new unreferenced files for inspection.
        for name in ("db", "photos"):
            target = self.root / name
            require(target.is_dir() and not target.is_symlink(), "Volume disappeared")
        for suffix in ("-wal", "-shm", "-journal"):
            sidecar = self.root / "db" / ("stack.sqlite" + suffix)
            if sidecar.exists() and not (folder / "db" / sidecar.name).exists():
                sidecar.rename(self.root / "db" / (sidecar.name + "." + folder.name))
        for name in ("db", "photos"):
            shell("rsync", "-ac", str(folder / name) + "/", self.root / name, timeout=1200)
        check_copy(self.root, folder)

    def rollback(self, tx):
        previous = tx["previous"]
        self.marker.touch()
        self.proxy(True)
        if tx["phase"] == "candidate":
            folder = self.backup / tx["backup"]
            require(folder in self.snapshots() and read(folder / "image.json") == previous, "No trusted backup")
            self.compose(tx["candidate"], "stop", "stack")
            self.restore(folder)
        self.start(previous)
        library(self.root)
        save(self.current, previous)
        save(self.failed, tx["candidate"])
        self.pending.unlink()
        self.marker.unlink()
        self.proxy(False)

    def run(self, initial=False, bootstrap=False):
        require(not self.pending.exists(), "Interrupted update, inspect pending.json and run --recover")
        require(not self.marker.exists() or initial, "Maintenance is already active")
        require(self.current.exists() != initial, "Use --init only for a new deployment")
        candidate = self.pull()
        if initial:
            self.marker.touch()
            self.proxy(True)
            if bootstrap:
                self.bootstrap(candidate)
            library(self.root)
            self.start(candidate)
            save(self.current, candidate)
            self.marker.unlink()
            self.proxy(False)
            return
        previous = read(self.current)
        self.verify_running(previous)
        self.remove_used_password()
        if self.check_candidate(previous, candidate):
            self.proxy(False)
            return
        self.space()
        key = str(time.time_ns()) + "-" + uuid.uuid4().hex[:8]
        tx = dict(previous=previous, candidate=candidate, backup=key, phase="stopping")
        save(self.pending, tx)
        self.marker.touch()
        self.proxy(True)
        try:
            self.compose(previous, "stop", "stack")
            folder = self.backup / key
            self.snapshot(folder, previous)
            tx["phase"] = "candidate"
            save(self.pending, tx)
            self.start(candidate)
            check_copy(self.root, folder)
            self.proxy(True)
            save(self.current, candidate)
        except Exception:
            self.rollback(tx)
            raise
        # Never rewind data once public writes can resume.
        self.pending.unlink()
        self.marker.unlink()
        self.proxy(False)
        for old in self.snapshots()[:-self.cfg["keep"]]:
            shutil.rmtree(old)


if __name__ == "__main__":
    import fcntl

    os.umask(0o077)
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    for option in ("init", "bootstrap", "nginx", "recover", "status"):
        mode.add_argument("--" + option, action="store_true")
    mode.add_argument("--switch-channel", choices=("acr", "ghcr"))
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    if args.dry_run and not args.switch_channel:
        parser.error("--dry-run requires --switch-channel")
    with (STATE / "update.lock").open("a") as lock:
        # Load the selected repository only after acquiring the shared lock.
        deadline = time.monotonic() + (20 if args.status or args.switch_channel else 0)
        while True:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise SystemExit("Stack updater is busy. Retry after the current operation finishes.")
                time.sleep(0.5)
        updater = Updater(read(SETTINGS), config_path=SETTINGS)
        if args.nginx:
            print(updater.nginx(), end="")
        elif args.recover:
            updater.rollback(read(updater.pending))
        elif args.status:
            updater.status()
        elif args.switch_channel:
            print(json.dumps(updater.switch_channel(args.switch_channel, args.dry_run)))
        else:
            updater.run(args.init or args.bootstrap, args.bootstrap)
