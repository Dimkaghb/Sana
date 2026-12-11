"""Start a fresh, local rehearsal using the installed environments and built web app."""
import sqlite3
from backend import accounts as login_accounts
import argparse
from contextlib import ExitStack
import json
import ipaddress
import os
from pathlib import Path
import secrets
import socket
import signal
import ssl
import subprocess
import sys
import tempfile
import time
from urllib.request import HTTPSHandler, ProxyHandler, build_opener
from urllib.error import URLError

from scripts.stage import ROOT


def stop(process):
    if process.poll() is None:
        process.send_signal(signal.SIGINT)
    try:
        process.wait(timeout=8)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()


def ready(process, url, timeout_seconds, tls_context=None):
    deadline = time.monotonic() + timeout_seconds
    opener = build_opener(ProxyHandler({}), HTTPSHandler(context=tls_context))
    while process.poll() is None and time.monotonic() < deadline:
        try:
            with opener.open(url, timeout=1) as response:
                return json.load(response)
        except (TimeoutError, URLError):
            time.sleep(.25)
    raise SystemExit("Service failed to become ready. Check dependencies and available ports.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", required=True, choices=("live", "mock"))
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--ml-port", type=int, default=8001)
    parser.add_argument("--lan-ip", type=ipaddress.IPv4Address, help="Laptop address on a private LAN; requires trusted TLS")
    parser.add_argument("--cert", type=Path, help="Server certificate for that IP")
    parser.add_argument("--key", type=Path, help="Server certificate private key")
    parser.add_argument("--ca", type=Path, help="Public CA certificate for the laptop readiness check")
    args = parser.parse_args()
    tls_args, trust = [], None
    host = str(args.lan_ip or "127.0.0.1")
    if args.lan_ip:
        if not any(args.lan_ip in ipaddress.ip_network(net) for net in
                   ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8")):
            parser.error("Use a private LAN or loopback IPv4 address")
        if not all(p and p.is_file() for p in (args.cert, args.key)) or (args.ca and not args.ca.is_file()):
            parser.error("Supply existing --cert and --key files and, if needed, the public --ca")
        tls_args = ["--ssl-certfile", str(args.cert.resolve()), "--ssl-keyfile", str(args.key.resolve())]
        trust = ssl.create_default_context(cafile=str(args.ca) if args.ca else None)
    elif args.cert or args.key or args.ca:
        parser.error("Specify --lan-ip when using TLS options")
    if not (ROOT / "frontend/dist/index.html").exists():
        parser.error("Run npm ci and npm run build in frontend first.")
    if args.mode == "live" and not (ROOT / "ml/.venv/bin/python").is_file():
        parser.error("Install the ML environment using ml/README.md.")
    # Reserve the intended ports before creating a rehearsal or probing readiness.
    ports = [(host, args.port)]
    if args.mode == "live":
        ports.append(("127.0.0.1", args.ml_port))
    with ExitStack() as checks:
        for address, port in ports:
            if not 1 <= port <= 65535:
                parser.error("Port must be in 1..65535.")
            probe = checks.enter_context(socket.socket())
            try:
                probe.bind((address, port))
            except OSError:
                parser.error(f"Address {address}:{port} is unavailable.")

    staging = ROOT / "backend/data/rehearsals"
    staging.mkdir(parents=True, exist_ok=True)
    run = Path(tempfile.mkdtemp(prefix="demo-", dir=staging))
    accounts = ("acc_student_101", "acc_victim_409", "acc_drop_772")
    guardians = {name: secrets.token_urlsafe(24) for name in accounts}
    analyst = secrets.token_urlsafe(24)
    db_path = run / "sessions.sqlite"
    passwords = {alias: secrets.token_urlsafe(16) for alias in (*accounts, "analyst")}
    with sqlite3.connect(db_path) as db:
        login_accounts.initialize(db)
        for alias, password in passwords.items():
            login_accounts.provision(db, alias, password, "analyst" if alias == "analyst" else "mobile")
    credentials = run / "access.json"
    with os.fdopen(
        os.open(credentials, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w"
    ) as f:
        json.dump({"logins": passwords, "analyst": analyst, "guardians": guardians}, f, indent=2)

    origin = f"{'https' if args.lan_ip else 'http'}://{host}:{args.port}"
    identity = f"http://127.0.0.1:{args.ml_port}"
    env = dict(os.environ, ML_MODE=args.mode, SANA_DB=str(run / "sessions.sqlite"),
               ML_DATA_DIR=str(run / "identity"), ML_ADMIN_TOKEN=secrets.token_urlsafe(32),
               ML_SERVICE_URL=identity, SANA_ALLOWED_ORIGINS=origin, SANA_ADMIN_TOKEN=analyst,
               SANA_GUARDIAN_TOKENS=json.dumps(guardians))
    # A fresh local rehearsal uses only its own identity store and synthetic model.
    for inherited in ("ML_QDRANT_URL", "ML_QDRANT_API_KEY", "ML_CALIBRATION_MANIFEST", "SANA_CALIBRATION_DIR"):
        env.pop(inherited, None)
    env["ML_MODEL_DIR"] = str(ROOT / "ml/artifacts/synthetic-v2")
    env["ML_SEED_POPULATION"] = "1"

    def terminate(signum, frame):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, terminate)
    with ExitStack() as processes:
        def start(python, app, port, *extra, bind="127.0.0.1"):
            child = subprocess.Popen([str(python), "-m", "uvicorn", app, "--host", bind,
                                      "--port", str(port), "--no-access-log", *extra], env=env, cwd=ROOT)
            processes.callback(stop, child)
            return child

        workers = []
        if args.mode == "live":
            print("Preparing the local identity model and population map…", flush=True)
            ml = start(ROOT / "ml/.venv/bin/python", "ml.app:app", args.ml_port)
            ready(ml, identity + "/health", timeout_seconds=600)
            workers.append(ml)
        backend = start(sys.executable, "scripts.stage:local_app", args.port, "--factory", *tls_args, bind=host)
        ready(backend, origin + "/ready", timeout_seconds=30, tls_context=trust)
        workers.append(backend)
        print(f"Dashboard: {origin}/dashboard\nMobile: {origin}/mobile\nGuardian: {origin}/guardian"
              f"\nLocal demo credentials: {credentials}\nCtrl-C stops this rehearsal.", flush=True)
        while all(worker.poll() is None for worker in workers):
            time.sleep(.5)
        raise SystemExit("A rehearsal service exited.")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
