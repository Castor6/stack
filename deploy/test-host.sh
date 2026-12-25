#!/usr/bin/env bash
set -euo pipefail
: "${RUNNER_TEMP:?Run on a disposable Linux CI runner}"
work=$(mktemp -d "$RUNNER_TEMP/stack-host.XXXXXXXX")
mkdir -p "$work"/{data/db,data/photos,state,backups}
openssl req -x509 -newkey rsa:2048 -nodes -subj /CN=127.0.0.1 -addext 'subjectAltName=IP:127.0.0.1' \
  -keyout "$work/key.pem" -out "$work/cert.pem" -days 1 2>/dev/null
docker build -t stack:host-test .
cd deploy
WORK="$work" python3 - <<'PY'
import json, os, subprocess, time
from pathlib import Path
from update import Updater, library, read

work = Path(os.environ["WORK"])
cfg = json.loads(Path("settings.example.json").read_text())
cfg.update(ip="127.0.0.1", data=str(work/"data"), backup=str(work/"backups"),
           key=str(work/"key.pem"), cert=str(work/"cert.pem"), ca=str(work/"cert.pem"),
           uid=os.getuid(), gid=os.getgid(), port=13211, public_port=13444)
host = Updater(cfg, work/"state", Path.cwd())
image = {"ref":"stack:host-test","id":subprocess.check_output(
    ["docker","image","inspect","--format","{{.Id}}","stack:host-test"],text=True).strip(),
    "commit":"test", "version":"1.0.1"}
host.pull = lambda: image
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
    assert read(host.current) == image
    assert (host.state/"initial-password").stat().st_mode & 0o077 == 0
    host.run()
    assert library(host.root)[-1] == {}
    print("Bootstrap, maintenance gate, mount verification and HTTPS succeeded")
finally:
    proc.terminate()
    proc.wait(timeout=10)
    host.compose(image, "down", "--timeout", "10")
PY
