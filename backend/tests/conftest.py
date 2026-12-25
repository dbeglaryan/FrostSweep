"""Shared fixtures for backend tests — no GUI dependencies."""

import json
import os
import sys
import tempfile

import pytest

# The default destinations are in ~/Downloads and are worked out when core.config is first
# imported. Move the home folder before that, so no test can touch the developer's own files.
_fake_home = tempfile.TemporaryDirectory(prefix='frostsweep-home-')
os.environ['HOME'] = os.environ['USERPROFILE'] = _fake_home.name

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from tests.client import TOKEN  # noqa: E402

# main.py takes the secret of its callers from the environment when it is first imported.
os.environ['FROSTSWEEP_TOKEN'] = TOKEN


@pytest.fixture(autouse=True)
def no_real_sync_roots(monkeypatch):
    """A plan looks for the folders cloud services keep in sync. Those are found in this
    computer's registry, its OneDrive variables and Dropbox's own settings, which no test may
    read, so every plan sees none unless a test gives it its own. test_syncroots.py calls the
    real function with invented settings."""
    from core import syncroots
    monkeypatch.setattr(syncroots, 'find_sync_roots', lambda *args, **kwargs: [])


@pytest.fixture()
def sample_files(tmp_path):
    src = tmp_path / "source"
    src.mkdir()
    extensions = ['.pdf', '.txt', '.jpg', '.png', '.mp3', '.mp4', '.exe', '.zip', '.psd', '.xyz']
    created = []
    for ext in extensions:
        f = src / f"sample{ext}"
        f.write_text(f"content for {ext}")
        created.append(f)
    return src, created


@pytest.fixture()
def nested_files(tmp_path):
    src = tmp_path / "nested_source"
    src.mkdir()
    (src / "file_a.txt").write_text("a")
    sub = src / "subdir"
    sub.mkdir()
    (sub / "file_b.pdf").write_text("b")
    (sub / "file_c.jpg").write_text("c")
    return src


@pytest.fixture()
def default_config():
    from core.config import get_default_config
    return get_default_config()


@pytest.fixture()
def default_categories(default_config):
    from core.config import get_categories
    return get_categories(default_config)
