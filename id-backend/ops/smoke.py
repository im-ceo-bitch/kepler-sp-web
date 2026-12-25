#!/usr/bin/env python3
"""Private staging test over real loopback HTTP. No external services or credentials."""
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.request import Request, build_opener, ProxyHandler
from urllib.error import HTTPError, URLError

if len(sys.argv) != 2:
    raise SystemExit("Usage: python3 ops/smoke.py path/to/spyder-id-runtime")

binary = str(Path(sys.argv[1]).resolve(strict=True))
with tempfile.TemporaryDirectory(prefix="spyder-runtime-test-") as tmp:
    root = Path(tmp)
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = dict(os.environ, SPYDER_ENV="staging", SPYDER_DATA_DIR=tmp,
               SPYDER_PORT=str(port), SPYDER_TEST_FIXTURES="1")
    def cli(*args, **kw):
        return subprocess.run([binary, *args], env=env, check=True, text=True,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, **kw).stdout.strip()

    cli("provision-test", "pilot-a", "pilot-a", "space-a", "personal", "Pilot A")
    cli("provision-test", "pilot-b", "pilot-b", "space-b", "business", "Pilot B")
    token = cli("issue-test-session", "pilot-a")
    other = cli("issue-test-session", "pilot-b")
    # Local connection explicitly ignores inherited proxy variables.
    opener = build_opener(ProxyHandler({}))
    def call(path, method="GET", data=None, cookie=None, extra=None):
        headers = dict(extra or {})
        if cookie:
            headers["Cookie"] = "__Host-spyder_session=" + cookie
        if data is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(data).encode()
        req = Request(origin + path, data=data, headers=headers, method=method)
        try:
            with opener.open(req, timeout=4) as r:
                return r.status, r.headers, json.load(r)
        except HTTPError as e:
            return e.code, e.headers, json.load(e)
    def start():
        log = open(root / "runtime.log", "ab")
        proc = subprocess.Popen([binary, "serve"], env=env, stdout=log, stderr=log)
        log.close()
        for _ in range(100):
            if proc.poll() is not None:
                raise RuntimeError("Runtime process exited unexpectedly")
            try:
                if call("/health/ready")[0] == 200:
                    return proc
            except (URLError, OSError):
                pass
            time.sleep(.05)
        proc.terminate()
        proc.wait(5)
        raise RuntimeError("Runtime not ready")
    def stop(proc):
        proc.terminate()
        try:
            proc.wait(8)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(5)
            raise RuntimeError("Graceful shutdown timed out")
        assert proc.returncode == 0
    process = start()
    try:
        status, _, sess = call("/v1/session", cookie=token)
        assert status == 200
        auth = {"Origin": origin, "X-CSRF-Token": sess["csrfToken"], "If-Match": '"v1"'}
        status, headers, draft = call("/v1/spaces/space-a/draft", "PUT",
            {"content":{"title":"Published after restart","template":"Executive"},"visibility":"public"},
            token, auth)
        assert status == 200 and headers["ETag"] == '"v2"' and draft["version"] == 2
        assert call("/v1/public/pilot-a")[0] == 404
        assert call("/v1/spaces/space-a/draft", cookie=other)[0] == 404
        assert call("/v1/spaces/space-a/publish", "POST", {"expectedVersion":2},token,auth)[0] == 200
        public = call("/v1/public/pilot-a")
        assert public[0] == 200 and public[1]["Cache-Control"] == "no-store"
        assert public[2]["content"]["title"] == "Published after restart"
        snapshot = root / "snapshot.sqlite"
        cli("backup", str(snapshot))
    finally:
        stop(process)
    process = start()
    try:
        assert call("/v1/public/pilot-a")[2] == public[2]
        assert call("/v1/session", cookie=token)[0] == 200
    finally:
        stop(process)
    # New environment path. Original database remains untouched.
    env["SPYDER_DATA_DIR"] = str(root / "restore")
    cli("restore", str(snapshot))
    process = start()
    try:
        assert call("/v1/session", cookie=token)[0] == 401
        assert call("/v1/public/pilot-a")[2] == public[2]
    finally:
        stop(process)
    absent=root/"no-such-runtime"
    missing_copy=root/"must-not-exist.sqlite"
    failed_backup=subprocess.run([binary,"backup",str(missing_copy)],
                                 env=dict(env,SPYDER_DATA_DIR=str(absent)),
                                 stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=5)
    assert failed_backup.returncode!=0 and not missing_copy.exists() and not absent.exists()
    reject = subprocess.run([binary,"serve"],env=dict(env,SPYDER_ENV="production"),
                            stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=5)
    assert reject.returncode != 0
    print("PASS: staging HTTP, session scope, draft/public separation, backup, restart, restore, revoked sessions, production guard")
