"""Run the built UI in two Chromium contexts against a private, disposable server."""
import asyncio
import os
from pathlib import Path
import secrets
import sqlite3
import tempfile

from backend import accounts
from scripts.check_demo import server
from scripts.stage import ROOT


async def main():
    if not (ROOT / 'frontend/dist/index.html').is_file():
        raise SystemExit('Build the frontend first: cd frontend && npm run build')
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory)
        passwords = {role: secrets.token_urlsafe(20) for role in ('analyst', 'mobile')}
        with sqlite3.connect(path / 'sessions.sqlite') as db:
            accounts.initialize(db)
            for role, password in passwords.items():
                accounts.provision(db, 'sync_' + role, password, role)
        async with server(path, authenticated_ui=True) as (_, origin, _token):
            child = await asyncio.create_subprocess_exec(
                'node', 'integration/phone-sync.mjs', cwd=ROOT / 'frontend',
                env=dict(os.environ, SYNC_ORIGIN=origin, SYNC_PHONE=passwords['mobile'],
                         SYNC_ANALYST=passwords['analyst']),
            )
            try:
                if await asyncio.wait_for(child.wait(), timeout=75):
                    raise SystemExit('Phone-to-dashboard integration check failed')
            finally:
                if child.returncode is None:
                    child.kill()
                    await child.wait()


if __name__ == '__main__':
    asyncio.run(main())
