"""A client that may call the backend, as the app's own window may.

conftest.py puts TOKEN in the environment before main.py is first imported, and main.py takes it
from there, as it does when the desktop shell starts it. test_access.py checks what happens to a
call without it.
"""
from typing import Any

from fastapi.testclient import TestClient

TOKEN = 'a-secret-for-tests-only'
HEADERS = {'X-FrostSweep-Token': TOKEN}


def api_client(**kwargs: Any) -> TestClient:
    from main import app
    return TestClient(app, base_url='http://127.0.0.1', headers=HEADERS, **kwargs)
