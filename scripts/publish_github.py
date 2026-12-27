"""Stage, verify and publish a tagged MeetScribe release. Requires Python 3.11+."""

import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tomllib
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import build_opener, HTTPRedirectHandler, Request

ROOT = Path(__file__).resolve().parents[1]
REPO = "adekang/meetscribe"
API = "https://api.github.com/repos/" + REPO
UPLOAD_API = "https://uploads.github.com/repos/" + REPO + "/releases/"
VERSION = re.compile(r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)")
SHA = re.compile(r"[0-9a-f]{40}")
PLATFORMS = ("windows-x86_64-nsis", "windows-x86_64-msi")


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, text=True).strip()


def token():
    if value := os.environ.get("GITHUB_TOKEN"):
        return value
    if os.environ.get("GITHUB_ACTIONS"):
        raise RuntimeError("Pass GITHUB_TOKEN to this Actions step")
    # Interactive development uses the same account as the repository's HTTPS remote.
    proc = subprocess.run(
        ["git", "credential", "fill"],
        cwd=ROOT,
        input=f"protocol=https\nhost=github.com\nusername={REPO.split('/')[0]}\n\n",
        capture_output=True,
        text=True,
        timeout=25,
        check=True,
        env=dict(os.environ, GIT_TERMINAL_PROMPT="0", GCM_INTERACTIVE="Never"),
    )
    fields = dict(row.split("=", 1) for row in proc.stdout.splitlines() if "=" in row)
    if not fields.get("password"):
        raise RuntimeError("No GitHub credential available")
    return fields["password"]


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class GitHub:
    def __init__(self):
        self.opener = build_opener(NoRedirect())
        self.auth = token()

    def request(self, method, path, *, body=None, asset=None):
        # Never pass our token to a URL received in a response, redirect or workflow input.
        if (
            not path.startswith("/")
            or ".." in path
            or not re.fullmatch(r"[/a-zA-Z0-9._?=&-]+", path)
        ):
            raise ValueError("Invalid GitHub route")
        url = API + path
        headers = {
            "Authorization": "Bearer " + self.auth,
            "User-Agent": "MeetScribe-release",
            "Accept": "application/vnd.github+json",
        }
        if asset is not None:
            if not re.fullmatch(r"/releases/[0-9]+/assets", path) or method != "POST":
                raise ValueError("Invalid upload route")
            url = (
                UPLOAD_API
                + path.removeprefix("/releases/")
                + "?"
                + urlencode({"name": asset})
            )
            headers["Content-Type"] = (
                "application/json"
                if asset == "latest.json"
                else "application/octet-stream"
            )
            payload = body
        elif body is not None:
            headers["Content-Type"] = "application/json"
            payload = json.dumps(body).encode()
        else:
            payload = None
        request = Request(url, data=payload, method=method, headers=headers)
        try:
            with self.opener.open(request, timeout=120) as response:
                return json.load(response)
        except HTTPError as err:
            raise RuntimeError(
                f"GitHub {method} {path} returned HTTP {err.code}"
            ) from None


def config_version(root):
    config = json.loads(
        (root / "src-tauri/tauri.conf.json").read_text(encoding="utf-8")
    )
    version = config["version"]
    if not isinstance(version, str) or not VERSION.fullmatch(version):
        raise ValueError("The release version must be a stable X.Y.Z")
    pkg = json.loads((root / "package.json").read_text(encoding="utf-8"))
    rust = tomllib.loads((root / "src-tauri/Cargo.toml").read_text(encoding="utf-8"))
    if version != pkg["version"] or version != rust["package"]["version"]:
        raise ValueError("The Tauri, Cargo and package.json versions must match")
    updater = config["plugins"]["updater"]
    if (
        (root / "src-tauri/update-repository.txt")
        .read_text(encoding="utf-8-sig")
        .strip()
        != REPO
        or updater["endpoints"]
        != [f"https://github.com/{REPO}/releases/latest/download/latest.json"]
        or updater.get("requireSignedVersion") is not True
    ):
        raise ValueError("Unexpected updater configuration")
    return version


def validate_signature_metadata(data, filename, version):
    # This checks packaging metadata. Tauri's signed_release test verifies the binary itself.
    encoded = data.decode("ascii").strip()
    lines = base64.b64decode(encoded, validate=True).decode().splitlines()
    if (
        len(lines) != 4
        or not lines[0].startswith("untrusted comment: ")
        or not lines[2].startswith("trusted comment: ")
    ):
        raise ValueError("Invalid updater signature document")
    if (
        len(base64.b64decode(lines[1], validate=True)) != 74
        or len(base64.b64decode(lines[3], validate=True)) != 64
    ):
        raise ValueError("Invalid updater signature size")
    fields = lines[2].removeprefix("trusted comment: ").split("\t")
    for field, value in (("file", filename), ("version", version)):
        if [entry for entry in fields if entry.startswith(field + ":")] != [
            f"{field}:{value}"
        ]:
            raise ValueError("Signature does not match installer name and version")
    return encoded


def read_assets(root, version):
    directory = root / "release" / version
    installers = [
        f"MeetScribe_{version}_x64-setup.exe",
        f"MeetScribe_{version}_x64_en-US.msi",
    ]
    names = installers + [name + ".sig" for name in installers] + ["latest.json"]
    if directory.resolve() != root.resolve() / "release" / version or set(
        p.name for p in directory.iterdir()
    ) != set(names):
        raise ValueError("Unexpected files or link in staged directory")
    files = {}
    for name in names:
        path = directory / name
        if (
            not path.is_file()
            or path.is_symlink()
            or path.resolve().parent != directory.resolve()
            or not path.stat().st_size
        ):
            raise ValueError("Only non-empty regular staged files can be uploaded")
        files[name] = path.read_bytes()
    manifest = json.loads(files["latest.json"])
    notes = (
        (root / "release-notes" / (version + ".md"))
        .read_text(encoding="utf-8-sig")
        .strip()
    )
    if (
        set(manifest) != {"version", "notes", "pub_date", "platforms"}
        or manifest["version"] != version
        or not notes
        or manifest["notes"].replace("\r\n", "\n").strip() != notes
    ):
        raise ValueError("Manifest does not match the release version and notes")
    platforms = {}
    for platform, filename in zip(PLATFORMS, installers, strict=True):
        signature = validate_signature_metadata(
            files[filename + ".sig"], filename, version
        )
        platforms[platform] = {
            "url": f"https://github.com/{REPO}/releases/download/v{version}/{filename}",
            "signature": signature,
        }
    platforms["windows-x86_64"] = platforms[PLATFORMS[0]]
    if manifest["platforms"] != platforms:
        raise ValueError("Incorrect release targets, URLs or signatures")
    return files, notes


def check_context(tag):
    if os.environ.get("GITHUB_ACTIONS") and (
        os.environ.get("GITHUB_REPOSITORY") != REPO
        or os.environ.get("GITHUB_REF") != "refs/tags/" + tag
        or os.environ.get("GITHUB_EVENT_NAME") not in ("push", "workflow_dispatch")
    ):
        raise RuntimeError(
            "Publication requires this repository's matching version tag"
        )


def verify_ref(api, tag):
    head = git("rev-parse", "HEAD")
    if not SHA.fullmatch(head) or api.request("GET", "/commits/master")["sha"] != head:
        raise RuntimeError("Checkout must be at the current remote master commit")
    ref = api.request("GET", f"/git/ref/tags/{tag}")
    if ref["ref"] != f"refs/tags/{tag}":
        raise RuntimeError("Wrong remote tag")
    obj = ref["object"]
    # Lightweight tags point to a commit. Annotated tags point to a tag object.
    targets = set()
    while obj["type"] == "tag":
        sha = obj["sha"]
        if not SHA.fullmatch(sha) or sha in targets or len(targets) >= 8:
            raise RuntimeError("Invalid annotated tag chain")
        targets.add(sha)
        obj = api.request("GET", f"/git/tags/{sha}")["object"]
    if obj["type"] != "commit" or obj["sha"] != head:
        raise RuntimeError("Remote tag does not point to the checked-out master commit")
    if os.environ.get("GITHUB_ACTIONS") and os.environ.get(
        "GITHUB_SHA"
    ) not in targets | {head}:
        raise RuntimeError("The triggering ref differs from the reviewed checkout")
    return head


def find_draft(api, tag):
    candidate = tuple(map(int, tag[1:].split(".")))
    draft = None
    page = 1
    while True:
        entries = api.request("GET", f"/releases?per_page=100&page={page}")
        for release in entries:
            existing = release["tag_name"]
            if release["draft"]:
                if existing == tag:
                    if draft is not None:
                        raise RuntimeError("Multiple drafts for the same tag")
                    draft = release
                continue
            number = existing.removeprefix("v")
            if existing == tag or (
                not release["prerelease"]
                and VERSION.fullmatch(number)
                and tuple(map(int, number.split("."))) >= candidate
            ):
                raise RuntimeError(
                    "Refusing to overwrite or downgrade a published release"
                )
        if len(entries) < 100:
            return draft
        page += 1


def check_draft(draft, tag, commit, notes, files):
    if (
        not draft["draft"]
        or draft["prerelease"]
        or draft["tag_name"] != tag
        or draft["name"] != "MeetScribe " + tag
        or draft["target_commitish"] != commit
        or draft["body"].replace("\r\n", "\n").strip() != notes
        or not isinstance(draft["id"], int)
    ):
        raise RuntimeError("Refusing to change an unrelated draft")
    present = {item["name"]: item for item in draft["assets"]}
    if len(present) != len(draft["assets"]) or not set(present).issubset(files):
        raise RuntimeError("Unexpected or duplicate assets in draft")
    for name, item in present.items():
        check_asset(item, name, files[name])
    return present


def check_asset(item, name, data):
    if (
        item["name"] != name
        or item["state"] != "uploaded"
        or item["size"] != len(data)
        or item.get("digest") != "sha256:" + hashlib.sha256(data).hexdigest()
    ):
        raise RuntimeError("Remote asset does not match local build: " + name)


def release(api, tag, files, notes, publish):
    commit = verify_ref(api, tag)
    draft = find_draft(api, tag)
    if draft is None:
        if publish:
            raise RuntimeError("Create and verify the draft before publishing")
        draft = api.request(
            "POST",
            "/releases",
            body={
                "tag_name": tag,
                "target_commitish": commit,
                "name": "MeetScribe " + tag,
                "body": notes,
                "draft": True,
                "prerelease": False,
            },
        )
    present = check_draft(draft, tag, commit, notes, files)
    path = f"/releases/{draft['id']}"
    for name, data in files.items():
        if name in present:
            continue
        if publish:
            raise RuntimeError("Incomplete draft")
        item = api.request("POST", path + "/assets", asset=name, body=data)
        check_asset(item, name, data)
        print("Verified", name, item["size"], flush=True)
    # Re-read the draft to catch edits and interrupted uploads before publishing.
    refreshed = api.request("GET", path)
    if refreshed["id"] != draft["id"] or set(
        check_draft(refreshed, tag, commit, notes, files)
    ) != set(files):
        raise RuntimeError("Incomplete or changed release draft")
    if publish:
        result = api.request(
            "PATCH",
            path,
            body={"draft": False, "prerelease": False, "make_latest": "true"},
        )
        if result["draft"] or result["prerelease"] or result["tag_name"] != tag:
            raise RuntimeError("Unexpected release status after publishing")
        print("Published", result["html_url"])
    else:
        print("Verified draft", draft["id"], tag)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument(
        "--publish", action="store_true", help="Publish an existing verified draft"
    )
    modes.add_argument(
        "--verify-only",
        action="store_true",
        help="Check staged file layout and metadata offline",
    )
    modes.add_argument(
        "--check-tag",
        action="store_true",
        help="Check the triggering tag and release order without writing",
    )
    args = parser.parse_args(argv)
    version = config_version(ROOT)
    tag = "v" + version
    if args.verify_only:
        read_assets(ROOT, version)
        print("Verified staged metadata", tag)
        return
    check_context(tag)
    if args.check_tag:
        api = GitHub()
        verify_ref(api, tag)
        find_draft(api, tag)
        print("Verified release tag", tag)
        return
    files, notes = read_assets(ROOT, version)
    release(GitHub(), tag, files, notes, args.publish)


if __name__ == "__main__":
    main()
