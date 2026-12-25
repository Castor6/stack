import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import registry as r


SHA = "1" * 40
DIGEST = "sha256:" + "a" * 64
EXPECTED = r.identity("1.0.2", SHA, DIGEST)
ENV = {"VERSION": EXPECTED["version"], "SHA": SHA, "DIGEST": DIGEST}
HOST = "crpi-example.cn-shenzhen.personal.cr.aliyuncs.com"


def info(number="1.0.2", digest=DIGEST, sha=SHA):
    return {"Architecture": "amd64", "Os": "linux", "Digest": digest,
            "Labels": {"org.opencontainers.image." + k: v for k, v in
                       [("source", r.SOURCE), ("revision", sha), ("version", number)]}}


class RegistryTests(unittest.TestCase):
    def test_acr_destination_restrictions(self):
        self.assertEqual(r.repository("ghcr"), "ghcr.io/castor6/stack")
        for image in ("ns/stack", HOST + "/ns/stack"):
            with patch.dict(os.environ, ACR_REGISTRY=HOST, ACR_IMAGE=image):
                self.assertEqual(r.repository("acr"), HOST + "/ns/stack")
        for host, image in [("other.invalid", "ns/stack"), (HOST, "ns/renewlet"),
                            (HOST, "ns/stack:stable"), (HOST, "other.invalid/ns/stack")]:
            with patch.dict(os.environ, ACR_REGISTRY=host, ACR_IMAGE=image), self.assertRaises(RuntimeError):
                r.repository("acr")

    def test_manifest_must_match_platform_source_commit_version_and_digest(self):
        for bad in (dict(info(), Architecture="arm64"), dict(info(), Os="windows"),
                    dict(info(), Labels={}), info(sha="9" * 40), info(digest="sha256:" + "b" * 64),
                    info("1.0.3"), info("v1.0.2")):
            with patch.object(r, "inspect", return_value=bad), self.assertRaises(RuntimeError):
                r.verify("source", EXPECTED)

    def test_unreachable_or_denied_does_not_allow_overwriting_tags(self):
        for error in ("denied", "timeout", "not found", "unauthorized"):
            result = subprocess.CompletedProcess([], 1, stderr=error)
            with patch.object(subprocess, "run", return_value=result), self.assertRaises(RuntimeError):
                r.inspect("ref", allow_missing=True)
        result = subprocess.CompletedProcess([], 1, stderr="manifest unknown")
        with patch.object(subprocess, "run", return_value=result):
            self.assertIsNone(r.inspect("ref", allow_missing=True))

    def test_immutable_checks_both_tags_before_first_write(self):
        with patch.object(r, "inspect", side_effect=[info(), None, info("1.0.3")]), \
             patch.object(r, "copy") as copy, self.assertRaisesRegex(RuntimeError, "conflict"):
            r.immutable("repo", EXPECTED, "source")
        copy.assert_not_called()
        with patch.object(r, "inspect", return_value=info()), patch.object(r, "copy") as copy:
            r.immutable("repo", EXPECTED, "source")
        copy.assert_not_called()
        with patch.object(r, "inspect", side_effect=[info(), None, info(), info()]), \
             patch.object(r, "copy") as copy:
            r.immutable("repo", EXPECTED, "source")
        copy.assert_called_once_with("source", "docker://repo:v1.0.2")

    def test_stable_rejects_regression_and_replacement(self):
        for stable in (info("1.0.10"), info(sha="2" * 40), info(digest="sha256:" + "c"*64)):
            with patch.object(r, "inspect", return_value=stable), self.assertRaisesRegex(RuntimeError, "backwards"):
                r.check_stable("repo", EXPECTED)
        for stable in (None, info("1.0.1"), info()):
            with patch.object(r, "inspect", return_value=stable):
                r.check_stable("repo", EXPECTED)

    def test_previous_release_falls_back_even_if_download_fails(self):
        with patch.object(r, "login", side_effect=lambda ch: ch), patch.object(r, "verify"), \
             patch.object(r, "copy", side_effect=[RuntimeError("offline"), None]) as copy:
            source = r.fetch(EXPECTED, Path("test"))
        self.assertEqual(source, "dir:" + str(Path("test")/"acr"))
        self.assertEqual(copy.call_args.args, ("docker://acr@" + DIGEST, source))

    def test_release_requires_successful_channel_and_expected_digest(self):
        with patch.object(r, "require_tip"), patch.object(r, "releases", return_value={}), \
             patch.object(r, "published", return_value=EXPECTED), patch.object(r, "run") as run:
            with patch.dict(os.environ, ENV, ACR_RESULT="", GHCR_RESULT="mismatch"), \
                 self.assertRaisesRegex(RuntimeError, "No verified"):
                r.finalize()
            run.assert_not_called()
            for result in ("ACR_RESULT", "GHCR_RESULT"):
                with patch.dict(os.environ, {**ENV, result: DIGEST}):
                    r.finalize()
            self.assertEqual(run.call_count, 2)

    def test_transfer_preserves_immutable_tags_and_only_advances_latest(self):
        with patch.object(r, "releases", return_value={"1.0.2": {}, "1.0.12": {}}), \
             patch.object(r, "published", return_value=EXPECTED), patch.object(r, "login", return_value="repo"), \
             patch.object(r, "fetch", return_value="source") as fetch, patch.object(r, "promote") as promote, \
             patch.object(r, "immutable") as immutable:
            with self.assertRaisesRegex(RuntimeError, "latest"):
                r.transfer("acr", "1.0.2", True)
            fetch.assert_not_called()
            r.transfer("acr", "1.0.2", False)
            self.assertEqual(fetch.call_args.args[2], ("ghcr", "acr"))
            immutable.assert_called_once_with("repo", EXPECTED, "source")
            promote.assert_not_called()

    def test_receipt_rejects_other_issuers_and_conflicting_candidates(self):
        entry = dict(context=r.RECEIPT, state="success", description="1.0.2 " + DIGEST,
                     creator={"login": "github-actions[bot]"}, target_url=r.SOURCE + "/actions/runs/99/artifacts/101")
        with patch.object(r, "api", return_value=[[entry]]):
            self.assertEqual(r.candidate_receipt("1.0.2", SHA), (DIGEST, "99", "101"))
        for bad in (dict(entry, creator={"login": "other"}), dict(entry, state="failure"),
                    dict(entry, description="1.0.2 sha256:" + "c"*64), dict(entry, target_url="https://example.com/")):
            with patch.object(r, "api", return_value=[[entry], [bad]]), self.assertRaises(RuntimeError):
                r.candidate_receipt("1.0.2", SHA)

    def test_release_asset_must_match_tag(self):
        release = dict(target_commitish=SHA, draft=False, prerelease=False, tag_name="v1.0.2")
        for bad in [dict(release, draft=True), dict(release, prerelease=True), dict(release, target_commitish="other")]:
            with patch.object(r, "api", side_effect=[bad, {"sha": SHA}]), self.assertRaises(RuntimeError):
                r.published("1.0.2")
        with patch.object(r, "api", side_effect=[release, {"sha": SHA}]), \
             patch.object(r, "output", return_value="malformed"), self.assertRaises(RuntimeError):
            r.published("1.0.2")

    def test_restored_artifact_cannot_change_its_manifest(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(r, "IMAGE", Path(temp)), \
             patch.object(r, "require_tip"), patch.object(r, "inspect", return_value=info()), \
             patch.dict(os.environ, ENV, RESTORED_DIGEST=DIGEST), patch.object(r, "run") as run:
            (r.IMAGE / "manifest.json").write_text(json.dumps({"unexpected": True}))
            with self.assertRaisesRegex(RuntimeError, "checksum"):
                r.candidate()
            run.assert_not_called()
