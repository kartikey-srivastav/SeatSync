"""Check installed Alpine packages in a local SeatSync image using official secfix records."""
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path
from urllib.request import Request, urlopen


def docker(image, entrypoint, *args, stdin=None):
    command = ["docker", "run", "--rm", "-i", "--read-only", "--network", "none",
               "--cap-drop", "ALL", "--entrypoint", entrypoint, image, *args]
    return subprocess.check_output(command, input=stdin)


def secdb(branch, repo):
    url = f"https://secdb.alpinelinux.org/v{branch}/{repo}.json"
    # Small ranged reads also work on proxies with short idle timeouts.
    with urlopen(Request(url, method="HEAD"), timeout=30) as response:
        size = int(response.headers["Content-Length"])
    chunks = []
    for start in range(0, size, 32768):
        end = min(start + 32768, size) - 1
        request = Request(url, headers={"Range": f"bytes={start}-{end}", "Accept-Encoding": "identity"})
        with urlopen(request, timeout=30) as response:
            chunk = response.read()
            if response.status == 200 and len(chunk) == size:
                return json.loads(chunk)
            if response.status != 206 or len(chunk) != end - start + 1:
                raise ValueError(f"Incomplete security database from {url}")
            chunks.append(chunk)
    return json.loads(b"".join(chunks))


def main(image, destination):
    release = docker(image, "cat", "/etc/alpine-release").decode().strip()
    if not re.fullmatch(r"\d+\.\d+\.\d+", release):
        raise ValueError("Expected a versioned Alpine image")
    branch = release.rsplit(".", 1)[0]
    inventory = docker(image, "cat", "/lib/apk/db/installed")
    packages = [dict(re.findall(r"^([PVo]):([^\n]+)", block, re.M))
                for block in inventory.decode().strip().split("\n\n")]
    fixes = {}
    for repo in ("main", "community"):
        for record in secdb(branch, repo)["packages"]:
            package = record["pkg"]
            fixes.setdefault(package["name"], {}).update(package["secfixes"])

    comparisons = []
    findings = []
    for package in packages:
        origin = package.get("o", package["P"])
        for fixed, issues in fixes.get(origin, {}).items():
            item = dict(package=package["P"], installed=package["V"], fixed=fixed, advisories=issues)
            # A secfix recorded at version zero predates every installed version.
            comparisons.append(item)
    pairs = "".join(f"{item['installed']} {item['fixed']}\n" for item in comparisons)
    results = docker(image, "sh", "-c",
                     'while read -r installed fixed; do apk version -t "$installed" "$fixed"; done',
                     stdin=pairs.encode()).decode().splitlines()
    if len(results) != len(comparisons) or any(op not in ("<", "=", ">") for op in results):
        raise ValueError("Incomplete Alpine version comparison")
    findings.extend(item for item, op in zip(comparisons, results) if op == "<")
    report = dict(image=image, alpine=release, inventorySha256=hashlib.sha256(inventory).hexdigest(),
                  packages=len(packages), comparisons=len(comparisons), findings=findings)
    destination.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"Alpine {release}: {len(packages)} packages, {len(comparisons)} comparisons, {len(findings)} findings")
    return int(bool(findings))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Usage: python tools/alpine-advisories.py LOCAL_IMAGE OUTPUT_JSON")
    sys.exit(main(sys.argv[1], Path(sys.argv[2])))
