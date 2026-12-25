"""Publish the same tested linux/amd64 manifest to independent registries."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile


REPO = "Castor6/stack"
SOURCE = "https://github.com/" + REPO
GHCR = "ghcr.io/castor6/stack"
WORK = Path(os.environ.get("RUNNER_TEMP", ".work")) / "stack-release"
IMAGE = WORK / "candidate"
RECEIPT = "stack/registry-candidate"
DIGEST = re.compile(r"sha256:[a-f0-9]{64}")
COMMIT = re.compile(r"[a-f0-9]{40}")
VERSION = re.compile(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def version(text):
    require(VERSION.fullmatch(text), "Expected a stable release version")
    return tuple(map(int, text.split(".")))


def run(*cmd, **kwargs):
    # Pass the registry secrets only through the login process's stdin.
    env = {k: v for k, v in os.environ.items() if k not in {"ACR_USERNAME", "ACR_PASSWORD"}}
    if cmd[0] != "gh":
        env.pop("GH_TOKEN", None)
    return subprocess.run(cmd, check=True, text=True, timeout=kwargs.pop("timeout", 120), env=env, **kwargs)


def output(*cmd):
    return run(*cmd, stdout=subprocess.PIPE).stdout.strip()


def api(path, *args):
    return json.loads(output("gh", "api", "repos/" + REPO + "/" + path, *args))


def action_output(key, value):
    with Path(os.environ["GITHUB_OUTPUT"]).open("a") as stream:
        stream.write(f"{key}={value}\n")


def require_tip(sha):
    require(COMMIT.fullmatch(sha) and output("git", "rev-parse", "HEAD") == sha
            and api("commits/main")["sha"] == sha, "Release commit is no longer the verified tip")


def repository(channel):
    if channel == "ghcr":
        return GHCR
    require(channel == "acr", "Unsupported channel")
    host = os.environ.get("ACR_REGISTRY", "")
    image = os.environ.get("ACR_IMAGE", "").removeprefix(host + "/")
    require(re.fullmatch(r"(?:[a-z0-9-]+\.)+cr\.aliyuncs\.com", host)
            or re.fullmatch(r"registry[.-][a-z0-9-]+\.aliyuncs\.com", host), "Invalid ACR_REGISTRY")
    require(re.fullmatch(r"[a-z0-9][a-z0-9_.-]*/stack", image), "Invalid ACR_IMAGE")
    return host + "/" + image


def login(channel):
    repo = repository(channel)
    if channel == "acr":
        username, password = os.environ.get("ACR_USERNAME"), os.environ.get("ACR_PASSWORD")
    else:
        username, password = os.environ.get("GITHUB_ACTOR"), os.environ.get("GH_TOKEN")
    require(username and password, "Missing registry credentials for " + channel)
    run("skopeo", "login", "--username", username, "--password-stdin", repo.split("/")[0],
        input=password + "\n", stdout=subprocess.DEVNULL)
    return repo


def inspect(ref, allow_missing=False):
    result = subprocess.run(["skopeo", "inspect", "--no-tags", ref], text=True, capture_output=True, timeout=120)
    if result.returncode == 0:
        return json.loads(result.stdout)
    if allow_missing and re.search(r"manifest unknown|name unknown|no such manifest", result.stderr, re.I):
        return None
    # A connection or authentication error must never be interpreted as a missing tag.
    raise RuntimeError("Cannot verify " + ref + ": " + result.stderr.strip())


def identity(number, sha, digest):
    version(number)
    require(COMMIT.fullmatch(sha) and DIGEST.fullmatch(digest), "Invalid release identity")
    return {"version": number, "commit": sha, "digest": digest}


def image_identity(info):
    labels = info.get("Labels") or {}
    require(info.get("Architecture") == "amd64" and info.get("Os") == "linux"
            and labels.get("org.opencontainers.image.source") == SOURCE, "Unexpected image platform or source")
    return identity(labels.get("org.opencontainers.image.version", ""),
                    labels.get("org.opencontainers.image.revision", ""), info.get("Digest", ""))


def verify(ref, expected):
    require(image_identity(inspect(ref)) == expected, "Image identity mismatch: " + ref)


def copy(source, target):
    run("skopeo", "copy", "--retry-times", "2", "--preserve-digests", source, target, timeout=600)


def releases():
    pages = api("releases?per_page=100", "--paginate", "--slurp")
    return {r["tag_name"][1:]: r for page in pages for r in page if not r["draft"] and not r["prerelease"]
            and r["tag_name"].startswith("v") and VERSION.fullmatch(r["tag_name"][1:])}


def published(number):
    version(number)
    tag = "v" + number
    release = api("releases/tags/" + tag)
    require(not release["draft"] and not release["prerelease"] and release["tag_name"] == tag,
            "Expected a published release")
    sha = api("commits/" + tag)["sha"]
    require(release["target_commitish"] == sha, "Release and Git tag disagree")
    digest = output("gh", "release", "download", tag, "-R", REPO, "-p", "image-digest.txt", "-O", "-")
    return identity(number, sha, digest)


def require_latest(number):
    require(max(releases(), key=version, default=None) == number, "Only the latest release can advance stable")


def fetch(expected, folder, channels=("ghcr", "acr")):
    """Keep the original manifest bytes, including pre-dual-registry Docker v2 releases."""
    errors = []
    for channel in channels:
        try:
            repo = login(channel)
            src = "docker://" + repo + "@" + expected["digest"]
            verify(src, expected)
            path = folder / channel
            target = "dir:" + str(path)
            copy(src, target)
            verify(target, expected)
            return target
        except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
            errors.append(f"{channel}: {exc}")
    raise RuntimeError("No verified source available: " + "; ".join(errors))


def check_stable(repo, expected):
    current = inspect("docker://" + repo + ":stable", allow_missing=True)
    if current is not None:
        old = image_identity(current)
        require(old == expected or version(old["version"]) < version(expected["version"]),
                "Refusing to move stable backwards or replace a released version")


def immutable(repo, expected, source):
    verify(source, expected)
    missing = []
    for tag in ("v" + expected["version"], "sha-" + expected["commit"]):
        ref = "docker://" + repo + ":" + tag
        info = inspect(ref, allow_missing=True)
        if info is None:
            missing.append(ref)
        else:
            require(image_identity(info) == expected, "Immutable tag conflict: " + ref)
    for ref in missing:
        copy(source, ref)
        verify(ref, expected)


def promote(repo, expected):
    require_latest(expected["version"])
    require(published(expected["version"]) == expected, "Promotion disagrees with release")
    prefix = "docker://" + repo
    verify(prefix + ":v" + expected["version"], expected)
    verify(prefix + ":sha-" + expected["commit"], expected)
    src = prefix + "@" + expected["digest"]
    verify(src, expected)
    check_stable(repo, expected)
    copy(src, prefix + ":stable")
    verify(prefix + ":stable", expected)


def transfer(channel, number, advance):
    expected = published(number)
    if advance:
        require_latest(number)
    repo = login(channel)
    if advance:
        check_stable(repo, expected)
    other = "acr" if channel == "ghcr" else "ghcr"
    with tempfile.TemporaryDirectory() as folder:
        source = fetch(expected, Path(folder), (other, channel))
        immutable(repo, expected, source)
    if advance:
        promote(repo, expected)
    print(f"Verified {channel} v{number} {expected['digest']}, advance_stable={advance}")


def candidate_receipt(number, sha):
    pages = api(f"commits/{sha}/statuses?per_page=100", "--paginate", "--slurp")
    found = None
    for status in (s for page in pages for s in page if s["context"] == RECEIPT):
        desc = re.fullmatch(re.escape(number) + r" (sha256:[0-9a-f]{64})", status["description"] or "")
        url = re.fullmatch(re.escape(SOURCE + "/actions/runs/") + r"([0-9]+)/artifacts/([0-9]+)",
                           status["target_url"] or "")
        require(status["state"] == "success" and status["creator"]["login"] == "github-actions[bot]"
                and desc and url, "Invalid candidate receipt")
        require(not found or found[0] == desc[1], "Conflicting candidate receipts")
        found = found or (desc[1], url[1], url[2])
    return found


def restore():
    number, sha = os.environ["VERSION"], os.environ["SHA"]
    version(number)
    require_tip(sha)
    receipt = candidate_receipt(number, sha)
    if receipt:
        digest, run_id, artifact = receipt
        meta = api("actions/artifacts/" + artifact)
        require(not meta["expired"] and meta["name"] == "stack-candidate-" + sha
                and str(meta["workflow_run"]["id"]) == run_id, "Original candidate artifact unavailable")
        action_output("artifact", artifact)
        action_output("run_id", run_id)
        action_output("digest", digest)


def build(number, sha):
    require_tip(sha)
    versions = releases()
    require(all(version(v) < version(number) for v in versions), "Do not rebuild an existing release")
    existing = subprocess.run(["gh", "api", f"repos/{REPO}/git/ref/tags/v{number}"],
                              text=True, capture_output=True, timeout=90)
    require(existing.returncode and "(HTTP 404)" in existing.stderr, "Release tag already exists or is unreadable")
    if versions:
        baseline = published(max(versions, key=version))
        with tempfile.TemporaryDirectory() as folder:
            previous = fetch(baseline, Path(folder))
            run("skopeo", "copy", previous, "docker-daemon:stack:baseline", timeout=600)
    run("docker", "build", "--pull", "--platform", "linux/amd64",
        "--label", "org.opencontainers.image.source=" + SOURCE,
        "--label", "org.opencontainers.image.revision=" + sha,
        "--label", "org.opencontainers.image.version=" + number, "-t", "stack:candidate", ".", timeout=1200)
    run("bash", "scripts/smoke.sh", "stack:candidate", timeout=600)
    if versions:
        run("bash", "scripts/smoke.sh", "stack:candidate", "stack:baseline", timeout=600)
    export_image("stack:candidate", IMAGE)


def export_image(tag, folder):
    folder.parent.mkdir(exist_ok=True, parents=True)
    run("skopeo", "copy", "--format", "v2s2", "--dest-compress", "docker-daemon:" + tag,
        "dir:" + str(folder), timeout=600)


def candidate():
    number, sha = os.environ["VERSION"], os.environ["SHA"]
    require_tip(sha)
    digest = os.environ.get("RESTORED_DIGEST")
    if not digest:
        build(number, sha)
    ref = "dir:" + str(IMAGE)
    actual = image_identity(inspect(ref))
    expected = identity(number, sha, digest or actual["digest"])
    require(actual == expected, "Candidate contradicts release identity")
    require("sha256:" + hashlib.sha256((IMAGE / "manifest.json").read_bytes()).hexdigest() == actual["digest"],
            "Candidate manifest checksum mismatch")
    if digest:
        run("skopeo", "copy", ref, "docker-daemon:stack:candidate", timeout=600)
    action_output("digest", expected["digest"])


def environment_identity():
    return identity(os.environ["VERSION"], os.environ["SHA"], os.environ["DIGEST"])


def record():
    expected = environment_identity()
    sha, number, digest = expected["commit"], expected["version"], expected["digest"]
    require_tip(sha)
    existing = candidate_receipt(number, sha)
    require(not existing or existing[0] == digest, "A different candidate already exists")
    if not existing:
        artifact, run_id = os.environ["ARTIFACT_ID"], os.environ["GITHUB_RUN_ID"]
        require(artifact.isdigit() and run_id.isdigit(), "Invalid artifact reference")
        payload = dict(state="success", context=RECEIPT, description=number + " " + digest,
                       target_url=f"{SOURCE}/actions/runs/{run_id}/artifacts/{artifact}")
        run("gh", "api", f"repos/{REPO}/statuses/{sha}", "--method", "POST", "--input", "-",
            input=json.dumps(payload), stdout=subprocess.DEVNULL)


def stage(channel):
    expected = environment_identity()
    require_tip(expected["commit"])
    repo = login(channel)
    check_stable(repo, expected)
    immutable(repo, expected, "dir:" + str(IMAGE))
    action_output("digest", expected["digest"])


def finalize():
    expected = environment_identity()
    sha, number, digest = expected["commit"], expected["version"], expected["digest"]
    require_tip(sha)
    require(digest in (os.getenv("ACR_RESULT"), os.getenv("GHCR_RESULT")), "No verified registry succeeded")
    if number not in releases():
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "image-digest.txt"
            path.write_text(digest + "\n")
            run("gh", "release", "create", "v" + number, str(path), "--target", sha, "--title", "v" + number,
                "-R", REPO, "--generate-notes")
    require(published(number) == expected, "Release and candidate disagree")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("restore", "candidate", "record", "stage", "finalize", "promote", "transfer"))
    parser.add_argument("--channel", choices=("acr", "ghcr"))
    parser.add_argument("--version")
    parser.add_argument("--advance-stable", action="store_true")
    args = parser.parse_args()
    require(os.environ["GITHUB_REPOSITORY"] == REPO and os.environ["GITHUB_REF"] == "refs/heads/main",
            "Publication is restricted to main")
    if args.action == "transfer":
        transfer(args.channel, args.version or "", args.advance_stable)
    elif args.action == "stage":
        stage(args.channel)
    elif args.action == "promote":
        expected = environment_identity()
        require_tip(expected["commit"])
        promote(login(args.channel), expected)
        print("Verified stable:", args.channel, expected)
    else:
        {"restore": restore, "candidate": candidate, "record": record, "finalize": finalize}[args.action]()


if __name__ == "__main__":
    main()
