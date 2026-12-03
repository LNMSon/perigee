"""Simulated transport; never reaches a provider."""

import pytest
from pipeline.jpl_clients import Client, ProviderError


class Response:
    def __init__(self, code, headers, body=b""):
        self.status_code = code
        self.headers = headers
        self.body = body

    def __enter__(self):
        return self

    def __exit__(self, *args):
        pass

    def iter_content(self, _):
        yield self.body


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("JPL_CONTACT", "testing@invalid.invalid")
    return Client(tmp_path)


def test_backoff(client, monkeypatch):
    req = []

    def transport(*a, **kw):
        req.append(kw)
        return Response(429, {"Retry-After": "3600"})

    monkeypatch.setattr(client.session, "get", transport)
    with pytest.raises(ProviderError, match="429"):
        client.get("cad", {})
    with pytest.raises(ProviderError, match="backoff"):
        client.get("sentry", {})
    assert len(req) == 1


@pytest.mark.parametrize(
    "body,cap", [(b'{"signature":{"version":"new"}}', 999), (b"123456", 5)]
)
def test_corrupt_or_oversize_not_cached(client, monkeypatch, body, cap):
    monkeypatch.setattr(client.session, "get", lambda *a, **kw: Response(200, {}, body))
    with pytest.raises(ProviderError):
        client.get("cad", {}, cap)
    assert not list(client.cache.glob("*.body"))


def test_conditional_cache(client, monkeypatch):
    replies = iter(
        [
            Response(
                200, {"ETag": "test"}, b'{"signature":{"version":"1.5"},"count":0}'
            ),
            Response(304, {}),
        ]
    )
    calls = []

    def transport(*a, **kw):
        calls.append(kw)
        return next(replies)

    monkeypatch.setattr(client.session, "get", transport)
    first = client.get("cad", {})
    assert first == client.get("cad", {})
    again = client.get("cad", {}, ttl=0)
    assert (
        first[1]["retrieved_utc"] == again[1]["retrieved_utc"]
        and calls[-1]["headers"] == {"If-None-Match": "test"}
        and len(calls) == 2
    )
