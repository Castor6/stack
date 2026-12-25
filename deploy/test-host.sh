#!/usr/bin/env bash
set -euo pipefail
: "${RUNNER_TEMP:?Run on a disposable Linux CI runner}"
work=$(mktemp -d "$RUNNER_TEMP/stack-host.XXXXXXXX")
mkdir -p "$work"/{data/db,data/photos,state,backups}
openssl req -x509 -newkey rsa:2048 -nodes -subj /CN=127.0.0.1 -addext 'subjectAltName=IP:127.0.0.1' \
  -keyout "$work/key.pem" -out "$work/cert.pem" -days 1 2>/dev/null
docker build -t stack:host-test \
  --label org.opencontainers.image.source=https://github.com/Castor6/stack \
  --label org.opencontainers.image.version=1.0.1 \
  --label "org.opencontainers.image.revision=$(git rev-parse HEAD)" .
registry=$(docker run -d --rm -p 127.0.0.1:15050:5000 \
  -v "$work/cert.pem:/cert.pem:ro" -v "$work/key.pem:/key.pem:ro" \
  -e REGISTRY_HTTP_TLS_CERTIFICATE=/cert.pem -e REGISTRY_HTTP_TLS_KEY=/key.pem registry:2.8.3)
trap 'docker stop "$registry" >/dev/null' EXIT
curl -fsS --retry 5 --retry-connrefused --cacert "$work/cert.pem" https://127.0.0.1:15050/v2/
cd deploy
WORK="$work" SSL_CERT_FILE="$work/cert.pem" PYTHONPATH=../scripts python3 - <<'PY'
import json, os, subprocess, time
from pathlib import Path
from unittest.mock import patch
import registry
from update import Updater, library, read, save

work = Path(os.environ["WORK"])
repos = {k: f"127.0.0.1:15050/{k}/stack" for k in ("ghcr", "acr")}
folder = work / "image"
registry.export_image("stack:host-test", folder)
source = "dir:" + str(folder)
expected = registry.image_identity(registry.inspect(source))
assert expected["commit"] == subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip()
registry.immutable(repos["ghcr"], expected, source)
with patch.object(registry, "published", return_value=expected), \
     patch.object(registry, "require_latest"), patch.object(registry, "login", side_effect=repos.__getitem__):
    registry.promote(repos["ghcr"], expected)
    registry.transfer("acr", expected["version"], True)
    registry.transfer("ghcr", expected["version"], False)
    baseline = registry.fetch(expected, work)
    registry.run("skopeo", "copy", baseline, "docker-daemon:stack:baseline")
for repo in repos.values():
    registry.verify("docker://"+repo+":stable", expected)

cfg = json.loads(Path("settings.example.json").read_text())
cfg.update(ip="127.0.0.1", data=str(work/"data"), backup=str(work/"backups"),
           key=str(work/"key.pem"), cert=str(work/"cert.pem"), ca=str(work/"cert.pem"),
           repository=repos["ghcr"], repositories=repos,
           uid=os.getuid(), gid=os.getgid(), port=13211, public_port=13444)
settings = work / "settings.json"
save(settings, cfg)
host = Updater(cfg, work/"state", Path.cwd(), settings)
site = host.nginx().replace("/var/lib/stack-update/", str(host.state)+"/")
conf = work / "nginx.conf"
conf.write_text("""daemon off;
error_log stderr;
pid nginx.pid;
events {}
http {
    client_body_temp_path body;
    proxy_temp_path proxy;
    fastcgi_temp_path fastcgi;
    uwsgi_temp_path uwsgi;
    scgi_temp_path scgi;
""" + site + "\n}")
proc = subprocess.Popen(["nginx","-p",str(work),"-c",str(conf)])
try:
    for _ in range(60):
        if (work/"nginx.pid").exists():
            break
        time.sleep(.1)
    assert proc.poll() is None
    os.umask(0o077)
    host.run(True,True)
    image = read(host.current)
    assert image["ref"] == repos["ghcr"] + "@" + expected["digest"]
    assert (host.state/"initial-password").stat().st_mode & 0o077 == 0
    cid = host.compose(image, "ps", "-q", "stack")
    assert host.switch_channel("acr", dry_run=True)["same_running_image"]
    assert read(settings) == cfg
    for channel in ("acr", "ghcr"):
        assert host.switch_channel(channel)["same_running_image"]
        assert read(settings)["repository"] == repos[channel]
        host = Updater(read(settings), work/"state", Path.cwd(), settings)
        host.run()
        assert host.compose(image, "ps", "-q", "stack") == cid
        assert not host.snapshots()
    assert library(host.root)[-1] == {}
    print("Dual-registry copy, bootstrap, TLS and round-trip source switches without restart succeeded")
finally:
    proc.terminate()
    proc.wait(timeout=10)
    host.compose({"ref":"stack:host-test"}, "down", "--timeout", "10")
PY
