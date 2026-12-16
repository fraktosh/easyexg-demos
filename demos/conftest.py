"""Fixtures for the demo tests: ``sim(mode, ...)`` and ``open_demo(name, sim, ...)``."""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
import harness  # noqa: E402


@pytest.fixture
def sim():
    running = []

    def start(mode, *options):
        running.append(harness.Sim(mode, *options))
        return running[-1]

    yield start
    for s in running:
        s.stop()


@pytest.fixture(scope="session")
def browser():
    playwright = pytest.importorskip("playwright.sync_api")
    try:
        with harness.chrome() as b:
            yield b
    except playwright.Error as exc:
        pytest.skip(f"no Chrome or Chromium: {exc}")


@pytest.fixture
def open_demo(browser):
    """Opens a demo page. The test fails if the page logs an error."""
    errors, contexts = [], []

    def start(name, sim, **query):
        context = browser.new_context(viewport={"width": 1280, "height": 720})
        contexts.append(context)
        page = context.new_page()
        page.set_default_timeout(20000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.goto(harness.page_url(name, sim, **query))
        return page

    yield start
    for c in contexts:
        c.close()
    assert errors == []
