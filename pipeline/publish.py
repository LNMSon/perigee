"""Publish only the checked staging tree to data-feed with an explicit expected ref."""

import argparse, json, os, re, subprocess, tempfile
from pathlib import Path
from .config import digest, encoded, save
from .display import receipt
from .contracts import validate
from .vector_contract import verify_vectors


def checked_bytes(folder, operational):
    path = folder / "manifest.json"
    if path.is_symlink():
        raise ValueError("symlink manifest")
    manifest = json.loads(path.read_bytes())
    rolling = manifest.get("schema") == 2
    if rolling:
        if set(manifest) != {"schema", "files", "display"}:
            raise ValueError("invalid v2 manifest")
        validate("manifest.json", {"schema": 1, "files": manifest["files"]})
    else:
        validate("manifest.json", manifest)
    raw = {}
    members = {}
    for name, rec in manifest["files"].items():
        path = folder / name
        b = path.read_bytes()
        if (
            path.is_symlink()
            or len(b) != rec["bytes"]
            or digest(b) != rec["sha256"]
        ):
            raise ValueError("invalid bundle member " + name)
        raw[name] = b
        members[name] = json.loads(b)
        validate(name, members[name])
    s = members["snapshot.json"]
    tracks = members["trajectories.json"]
    ids = {r["id"] for r in s["encounters"]}
    groups = [r["id"] for r in tracks["tracks"] + tracks["gaps"]]
    if (
        len(ids) != len(s["encounters"])
        or len(groups) != len(set(groups))
        or ids != set(groups)
    ):
        raise ValueError("trajectory coverage mismatch")
    verify_vectors(s, tracks)
    if (operational or rolling) and (
        s["mode"] != "operational"
        or not all(
            any(r["source"] == src and r["status"] == "verified" for r in s["sources"])
            for src in ("cad", "sentry")
        )
        or any(r["status"] != "verified" for r in s["sources"])
        or members["ai_model_report.json"]["status"] != "trained"
    ):
        raise ValueError("incomplete operational publication")
    if operational or rolling:
        display = receipt(manifest["files"], members)
        if rolling and manifest["display"] != display:
            raise ValueError("invalid display receipt")
        manifest = {"schema": 2, "files": manifest["files"], "display": display}
    raw["manifest.json"] = encoded(manifest)
    return raw


def verify(folder, operational=False):
    return sorted(checked_bytes(folder, operational))


def seal(folder):
    # Only the staging manifest is replaced; never rewrite the member bytes.
    save(folder / "manifest.json", json.loads(checked_bytes(folder, True)["manifest.json"]))


def publish(folder, remote, expected):
    if expected and not re.fullmatch("[0-9a-f]{40}", expected):
        raise ValueError("invalid expected commit")
    publication = checked_bytes(folder, True)
    with tempfile.TemporaryDirectory() as tmp:
        env = {**os.environ, "GIT_INDEX_FILE": str(Path(tmp) / "index")}

        def git(*args, body=None):
            return (
                subprocess.run(
                    ["git", *args],
                    input=body,
                    stdout=subprocess.PIPE,
                    check=True,
                    env=env,
                )
                .stdout.decode()
                .strip()
            )

        ref = "refs/heads/data-feed"
        observed = git("ls-remote", "--heads", remote, ref).split()
        if (observed[0] if observed else "") != expected:
            raise ValueError("stale expected data-feed ref")
        for n, contents in publication.items():
            oid = git("hash-object", "-w", "--stdin", body=contents)
            git("update-index", "--add", "--cacheinfo", f"100644,{oid},{n}")
        tree = git("write-tree")
        sha = git(
            "-c",
            "user.name=Perigee Feed",
            "-c",
            "user.email=feed@localhost",
            "commit-tree",
            tree,
            "-m",
            "Publish verified Perigee bundle",
        )
        ref = "refs/heads/data-feed"
        git(
            "push",
            "--atomic",
            f"--force-with-lease={ref}:{expected}",
            remote,
            f"{sha}:{ref}",
        )
        return sha


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("folder", type=Path)
    p.add_argument("--remote")
    p.add_argument("--expected")
    p.add_argument("--seal", action="store_true", help="seal a verified operational staging manifest as v2")
    a = p.parse_args()
    print(
        publish(a.folder, a.remote, a.expected)
        if a.remote and a.expected is not None
        else seal(a.folder) if a.seal else verify(a.folder)
    )
