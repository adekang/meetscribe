"""No network, credentials, Git repository or actual installers are needed."""

import base64
from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

import publish_github as publisher

HEAD = "a" * 40
OTHER = "b" * 40
TAG = "v1.6.0"
NOTES = "第一条\n第二条"
FILES = {"app.exe": b"binary", "latest.json": b"metadata"}
CI = {
    "GITHUB_ACTIONS": "true",
    "GITHUB_REPOSITORY": publisher.REPO,
    "GITHUB_REF": "refs/tags/" + TAG,
    "GITHUB_SHA": HEAD,
    "GITHUB_EVENT_NAME": "push",
}


def fake_asset(name, data):
    return {
        "name": name,
        "size": len(data),
        "state": "uploaded",
        "digest": "sha256:" + hashlib.sha256(data).hexdigest(),
    }


def fixture(root):
    version = TAG[1:]
    tauri = root / "src-tauri"
    directory = root / "release" / version
    directory.mkdir(parents=True)
    tauri.mkdir()
    (root / "release-notes").mkdir()
    (root / "release-notes" / (version + ".md")).write_text(NOTES, encoding="utf8")
    (root / "package.json").write_text(json.dumps({"version": version}))
    (tauri / "Cargo.toml").write_text(f'[package]\nversion = "{version}"\n')
    (tauri / "update-repository.txt").write_text(publisher.REPO)
    config = {
        "version": version,
        "plugins": {
            "updater": {
                "endpoints": [
                    f"https://github.com/{publisher.REPO}/releases/latest/download/latest.json"
                ],
                "requireSignedVersion": True,
            }
        },
    }
    (tauri / "tauri.conf.json").write_text(json.dumps(config))
    platforms = {}
    for platform, suffix in zip(
        publisher.PLATFORMS, ["-setup.exe", "_en-US.msi"], strict=True
    ):
        name = f"MeetScribe_{version}_x64" + suffix
        lines = [
            "untrusted comment: test",
            base64.b64encode(bytes(74)).decode(),
            "trusted comment: timestamp:123\tfile:" + name + "\tversion:" + version,
            base64.b64encode(bytes(64)).decode(),
        ]
        sig = base64.b64encode("\n".join(lines).encode()).decode()
        (directory / name).write_bytes(b"local fixture")
        (directory / (name + ".sig")).write_text(sig)
        platforms[platform] = {
            "url": f"https://github.com/{publisher.REPO}/releases/download/{TAG}/{name}",
            "signature": sig,
        }
    platforms["windows-x86_64"] = platforms[publisher.PLATFORMS[0]]
    manifest = {
        "version": version,
        "notes": NOTES,
        "pub_date": "2026-01-01T00:00:00Z",
        "platforms": platforms,
    }
    (directory / "latest.json").write_text(json.dumps(manifest))
    return directory


class LocalAssets(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch("builtins.print"))
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.directory = fixture(self.root)
        self.enterContext(patch.object(publisher, "ROOT", self.root))
        self.enterContext(
            patch.object(
                publisher, "GitHub", side_effect=AssertionError("Network forbidden")
            )
        )

    def test_verify_only_does_not_need_network_or_tag(self):
        with patch.dict(
            os.environ,
            {"GITHUB_ACTIONS": "true", "GITHUB_REF": "refs/heads/master"},
            clear=True,
        ):
            publisher.main(["--verify-only"])

    def test_reject_unknown_or_missing_files(self):
        bad = self.directory / "secrets.txt"
        bad.write_text("never upload this")
        with self.assertRaises(ValueError):
            publisher.main(["--verify-only"])
        bad.unlink()
        next(self.directory.glob("*.msi")).unlink()
        with self.assertRaises(ValueError):
            publisher.main(["--verify-only"])

    def test_reject_unexpected_target_or_wrong_signature(self):
        path = self.directory / "latest.json"
        original = path.read_text()
        for field, value in (
            ("signature", "fake"),
            ("url", "https://example.org/other.exe"),
        ):
            manifest = json.loads(original)
            manifest["platforms"]["windows-x86_64-msi"][field] = value
            path.write_text(json.dumps(manifest))
            with self.assertRaises(ValueError):
                publisher.main(["--verify-only"])
        path.write_text(original)
        next(self.directory.glob("*.sig")).write_text("incorrect")
        with self.assertRaises(ValueError):
            publisher.main(["--verify-only"])

    def test_reject_cross_package_version_mismatch(self):
        (self.root / "package.json").write_text('{"version":"1.5.0"}')
        with self.assertRaises(ValueError):
            publisher.main(["--verify-only"])


class FakeGitHub:
    def __init__(self):
        self.master = HEAD
        self.object = {"type": "commit", "sha": HEAD}
        self.entries = [{"draft": False, "tag_name": "v1.5.0", "prerelease": False}]
        self.writes = []

    def request(self, method, path, *, body=None, asset=None):
        if method == "GET":
            if path == "/commits/master":
                return {"sha": self.master}
            if path == "/git/ref/tags/" + TAG:
                return {"ref": "refs/tags/" + TAG, "object": self.object}
            if path == "/git/tags/" + OTHER:
                return {"object": {"type": "commit", "sha": HEAD}}
            if path.startswith("/releases?"):
                page = int(path.split("page=")[-1])
                return deepcopy(self.entries[100 * (page - 1) : 100 * page])
            if path == "/releases/1":
                return deepcopy(self.entries[-1])
        self.writes.append((method, path, asset))
        if method == "POST" and path == "/releases":
            draft = {
                **body,
                "id": 1,
                "assets": [],
                "html_url": "https://github.com/" + publisher.REPO,
            }
            self.entries.append(draft)
            return deepcopy(draft)
        if method == "POST" and path == "/releases/1/assets":
            item = fake_asset(asset, body)
            self.entries[-1]["assets"].append(item)
            return deepcopy(item)
        if method == "PATCH" and path == "/releases/1":
            self.entries[-1].update(body)
            return deepcopy(self.entries[-1])
        raise AssertionError((method, path))


class ReleaseContract(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch("builtins.print"))
        self.enterContext(patch.dict(os.environ, CI, clear=True))
        self.enterContext(patch.object(publisher, "git", return_value=HEAD))
        self.api = FakeGitHub()

    def stage(self, publish=False):
        publisher.release(self.api, TAG, FILES, NOTES, publish=publish)

    def test_preflight_does_not_read_installer_or_mutate_release(self):
        with (
            patch.object(publisher, "GitHub", return_value=self.api),
            patch.object(publisher, "config_version", return_value=TAG[1:]),
            patch.object(
                publisher, "read_assets", side_effect=AssertionError("not yet built")
            ),
        ):
            publisher.main(["--check-tag"])
        self.assertEqual(self.api.writes, [])

    def test_actions_does_not_fall_back_to_saved_credentials(self):
        with patch.object(
            publisher.subprocess, "run", side_effect=AssertionError("No GCM")
        ):
            with self.assertRaises(RuntimeError):
                publisher.token()
            os.environ["GITHUB_TOKEN"] = "unit-test"
            self.assertEqual(publisher.token(), "unit-test")

    def test_wrong_ref_repo_or_event_is_rejected(self):
        publisher.check_context(TAG)
        for key, value in (
            ("GITHUB_REF", "refs/heads/master"),
            ("GITHUB_REF", "refs/tags/v1.7.0"),
            ("GITHUB_REPOSITORY", "fork/meetscribe"),
            ("GITHUB_EVENT_NAME", "pull_request"),
        ):
            with patch.dict(os.environ, {key: value}), self.assertRaises(RuntimeError):
                publisher.check_context(TAG)

    def test_reject_token_redirects_and_external_routes(self):
        os.environ["GITHUB_TOKEN"] = "unit-test"
        client = publisher.GitHub()
        client.opener = Mock()
        for path in [
            "https://other.example.com/",
            "/../another-repo/releases",
            "/a%2fb",
        ]:
            with self.assertRaises(ValueError):
                client.request("GET", path)
        self.assertIsNone(publisher.NoRedirect().redirect_request())
        client.opener.open.assert_not_called()

    def test_lightweight_and_annotated_tag_resolution(self):
        self.assertEqual(publisher.verify_ref(self.api, TAG), HEAD)
        self.api.object = {"type": "tag", "sha": OTHER}
        self.assertEqual(publisher.verify_ref(self.api, TAG), HEAD)
        os.environ["GITHUB_SHA"] = OTHER
        self.assertEqual(publisher.verify_ref(self.api, TAG), HEAD)

    def test_wrong_tag_commit_master_or_triggering_sha_stops_before_upload(self):
        self.api.object = {"type": "commit", "sha": OTHER}
        with self.assertRaises(RuntimeError):
            self.stage()
        self.api.object = {"type": "commit", "sha": HEAD}
        self.api.master = OTHER
        with self.assertRaises(RuntimeError):
            self.stage()
        self.api.master = HEAD
        os.environ["GITHUB_SHA"] = OTHER
        with self.assertRaises(RuntimeError):
            self.stage()
        self.assertEqual(self.api.writes, [])

    def test_refuse_existing_and_newer_releases_including_later_pages(self):
        for tag in [TAG, "v1.10.0", "2.0.0"]:
            self.api.entries = self.api.entries[:1] * 100 + [
                {"tag_name": tag, "draft": False, "prerelease": False}
            ]
            with self.assertRaises(RuntimeError):
                self.stage()
        self.assertEqual(self.api.writes, [])

    def test_resume_only_missing_assets_and_never_overwrite_public_release(self):
        self.stage()
        self.api.entries[-1]["assets"].pop()
        self.api.writes.clear()
        with self.assertRaises(RuntimeError):
            self.stage(True)
        self.assertEqual(self.api.writes, [])
        self.stage()
        self.assertEqual(
            self.api.writes, [("POST", "/releases/1/assets", "latest.json")]
        )
        self.stage()
        self.assertEqual(len(self.api.writes), 1)
        self.stage(True)
        self.assertEqual(self.api.writes[-1], ("PATCH", "/releases/1", None))
        with self.assertRaises(RuntimeError):
            self.stage(True)
        self.assertEqual(len(self.api.writes), 2)

    def test_draft_changes_and_mismatched_digest_abort_before_write(self):
        self.stage()
        original = self.api.entries[-1]
        self.api.writes.clear()
        for field, value in (
            ("target_commitish", OTHER),
            ("prerelease", True),
            ("body", "other notes"),
        ):
            self.api.entries[-1] = {**original, field: value}
            with self.assertRaises(RuntimeError):
                self.stage(True)
        self.api.entries[-1] = original
        original["assets"][0]["digest"] = "sha256:wrong"
        with self.assertRaises(RuntimeError):
            self.stage()
        original["assets"].append(fake_asset("unexpected", b"x"))
        with self.assertRaises(RuntimeError):
            self.stage(True)
        self.assertEqual(self.api.writes, [])


if __name__ == "__main__":
    unittest.main()
