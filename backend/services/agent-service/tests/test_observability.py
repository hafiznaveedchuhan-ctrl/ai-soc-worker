"""Future AGI tracing is opt-in: it never starts, and never fails, without keys or packages."""

import importlib
from types import ModuleType

import pytest
from agent_service.observability import setup_futureagi_tracing


def test_off_without_keys(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("FI_API_KEY", raising=False)
    monkeypatch.delenv("FI_SECRET_KEY", raising=False)
    assert setup_futureagi_tracing() is False


def test_off_when_packages_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("FI_API_KEY", "test-key")
    monkeypatch.setenv("FI_SECRET_KEY", "test-secret")

    def missing(name: str) -> ModuleType:
        raise ImportError(name)

    monkeypatch.setattr(importlib, "import_module", missing)
    assert setup_futureagi_tracing() is False
