"""Test an isolated, production-configured Rust runtime through its edge gateway.
Uses temporary state and an ephemeral key. Does not reach public Cloudflare or providers.
"""
import http.client
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import time

binary = Path(sys.argv[1]).resolve()
gateway = (Path(__file__).resolve().parents[2] / "id-web/edge/origin.mjs")
def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]

def request(p, path, headers=None, method="GET", body=None):
    conn = http.client.HTTPConnection("127.0.0.1", p, timeout=3)
    try:
        conn.request(method, path, body=body, headers=headers or {})
        res=conn.getresponse()
        return res.status, json.loads(res.read())
    finally:
        conn.close()

with tempfile.TemporaryDirectory(prefix="spyder-production-test-") as data:
    # Make the test independent of operator credentials or inherited secrets.
    env = {k: v for k, v in os.environ.items() if not k.startswith("SPYDER_")}
    env.update(SPYDER_ENV="production", SPYDER_DATA_DIR=data,
               SPYDER_PORT=str(port()), SPYDER_WEB_ORIGIN="https://id.spyder.ac",
               SPYDER_TEST_FIXTURES="0")
    refused = subprocess.run([binary, "serve"], env=env, capture_output=True, timeout=5)
    assert refused.returncode != 0 and not (Path(data) / "production").exists()
    env["SPYDER_LAUNCH_APPROVED"]="1"
    fixtures = subprocess.run([binary, "provision-test", "alice", "a", "b", "c", "d"],
                              env=env, capture_output=True, timeout=5)
    assert fixtures.returncode != 0
    key, proxy = secrets.token_hex(32), port()
    services=[]
    try:
        services.append(subprocess.Popen([binary, "serve"], env=env,
                                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        services.append(subprocess.Popen(["node", str(gateway)], env=dict(
            env, SPYDER_ID_ORIGIN_KEY=key, SPYDER_ID_GATEWAY_PORT=str(proxy)),
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        auth = {"Host":"id-origin.spyder.ac", "X-Spyder-Edge-Key":key}
        for _ in range(60):
            try:
                if request(proxy, "/health/ready", auth)==(200, {"status":"ok"}):
                    break
            except OSError:
                pass
            if any(s.poll() is not None for s in services):
                raise RuntimeError("production test process exited")
            time.sleep(.1)
        else:
            raise RuntimeError("production origin not ready")
        assert request(proxy, "/health/ready", {"Host":"id-origin.spyder.ac"})[0]==403
        assert request(proxy, "/health/ready", dict(auth, Host="other.spyder.ac"))[0]==403
        assert request(proxy, "/health/metrics", auth)[0]==404
        status, caps=request(proxy, "/v1/public/identity/capabilities", auth)
        assert status==200 and caps["rpId"]=="id.spyder.ac"
        assert caps["origin"]=="https://id.spyder.ac" and caps["passkey"] is True
        assert caps["chain"]=="not_connected" and caps["native"] is False
        assert all(caps[k] is False for k in ("google","apple","email"))
        assert request(proxy, "/v1/session", auth)[0]==401
        assert request(proxy, "/v1/session/logout", dict(auth, Origin="https://other.spyder.ac"),
                       "POST", "{}")[0]==403
        assert request(proxy, "/v1/session/logout", auth, "POST", "{}")[0]==403
        print("PASS: production guard, isolated data, fixtures off, protected origin, RP ID, private session and fail-closed capabilities")
    finally:
        for s in reversed(services):
            s.terminate()
            try:
                s.wait(timeout=5)
            except subprocess.TimeoutExpired:
                s.kill()
                s.wait()
