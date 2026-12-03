"""Publish only the checked staging tree to data-feed with an explicit expected ref."""

import argparse, os, re, subprocess, tempfile
from pathlib import Path
from .config import digest, load
from .ingest import NAMES


def verify(folder, operational=False):
    manifest = load(folder / "manifest.json")
    names = {n + ".json" for n in NAMES}
    if manifest["schema"] != 1 or set(manifest["files"]) != names:
        raise ValueError("invalid manifest members")
    for name, rec in manifest["files"].items():
        path = folder / name
        b = path.read_bytes()
        if (
            path.is_symlink()
            or len(b) != rec["bytes"]
            or digest(b) != rec["sha256"]
            or load(path)["schema"] != 1
        ):
            raise ValueError("invalid bundle member " + name)
    s = load(folder / "snapshot.json")
    tracks = load(folder / "trajectories.json")
    ids = {r["id"] for r in s["encounters"]}
    groups = [r["id"] for r in tracks["tracks"] + tracks["gaps"]]
    if (
        len(ids) != len(s["encounters"])
        or len(groups) != len(set(groups))
        or ids != set(groups)
    ):
        raise ValueError("trajectory coverage mismatch")
    if operational and (
        s["mode"] != "operational"
        or not all(
            any(r["source"] == src and r["status"] == "verified" for r in s["sources"])
            for src in ("cad", "sentry")
        )
        or any(r["status"] != "verified" for r in s["sources"])
        or load(folder / "ai_model_report.json")["status"] != "trained"
    ):
        raise ValueError("incomplete operational publication")
    return sorted(names | {"manifest.json"})


def publish(folder, remote, expected):
    if expected and not re.fullmatch("[0-9a-f]{40}", expected):
        raise ValueError("invalid expected commit")
    names = verify(folder, True)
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
        for n in names:
            oid = git("hash-object", "-w", "--stdin", body=(folder / n).read_bytes())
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
    a = p.parse_args()
    print(
        publish(a.folder, a.remote, a.expected)
        if a.remote and a.expected is not None
        else verify(a.folder)
    )
