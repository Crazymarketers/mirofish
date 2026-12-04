import json
import time

import httpx
import pytest
import respx

from conftest import OTHER_TENANT, REAL_KEY, TENANT, TOKEN, FakeClock, auth

UPSTREAM = "https://llm.example.test/v1/chat/completions"
FINAL = {"succeeded", "failed", "stopped", "cancelled"}


def chat_reply(prompt=100, completion=20, content="hello"):
    return httpx.Response(200, json={"id": "x", "object": "chat.completion", "model": "test-model",
                                     "choices": [{"index": 0, "message": {"role": "assistant", "content": content},
                                                  "finish_reason": "stop"}],
                                     "usage": {"prompt_tokens": prompt, "completion_tokens": completion,
                                               "total_tokens": prompt + completion}})


def start(client, scenario, inputs=None, limits=None, start=True, tenant=TENANT):
    body = {"tenant_id": tenant, "scenario": scenario, "inputs": inputs or {}, "start": start}
    if limits:
        body["limits"] = limits
    return client.post("/runs", json=body, headers=auth(tenant))


def wait(client, run_id, statuses=FINAL, timeout=20.0, tenant=TENANT):
    end = time.time() + timeout
    while time.time() < end:
        body = client.get(f"/runs/{run_id}", headers=auth(tenant)).json()
        if body.get("status") in statuses:
            return body
        time.sleep(0.1)
    raise AssertionError(f"run {run_id} never reached {statuses}: {body}")


def test_health_open_and_has_no_secrets(make_client):
    c = make_client()
    r = c.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {"status", "engine", "version", "upstream_commit", "llm_mode", "source_url", "issues"}
    assert body["upstream_commit"] == "a" * 40 and body["status"] == "ok" and body["issues"] == []
    assert TOKEN not in r.text and REAL_KEY not in r.text and "llm.example.test" not in r.text


def test_runs_require_bearer(make_client):
    c = make_client()
    body = {"tenant_id": TENANT, "scenario": "echo", "inputs": {}}
    assert c.post("/runs", json=body).status_code == 401
    assert c.post("/runs", json=body, headers={"Authorization": "Bearer wrong"}).status_code == 401


def test_post_run_validates_and_caps_body(make_client):
    c = make_client()
    assert start(c, "nope").status_code == 422
    assert start(c, "echo", {"calls": 99}).status_code == 422
    assert c.post("/runs", json={"tenant_id": "not-a-uuid", "scenario": "echo"}, headers=auth()).status_code == 422
    big = {"tenant_id": TENANT, "scenario": "echo", "inputs": {"text": "x" * 300_000}}
    assert c.post("/runs", content=json.dumps(big), headers={**auth(), "Content-Type": "application/json"}).status_code == 413


def test_second_run_gets_429_with_retry_after(make_client):
    c = make_client()
    first = start(c, "cooperative")
    assert first.status_code == 202
    second = start(c, "cooperative")
    assert second.status_code == 429 and second.headers["Retry-After"] == "30"
    c.post(f"/runs/{first.json()['run_id']}/cancel", headers=auth())
    wait(c, first.json()["run_id"])


def test_get_run_other_tenant_is_404(make_client):
    c = make_client("mock")
    rid = start(c, "echo").json()["run_id"]
    wait(c, rid)
    assert c.get(f"/runs/{rid}", headers=auth(OTHER_TENANT)).status_code == 404
    assert c.get("/runs/00000000-0000-4000-8000-000000000000", headers=auth()).status_code == 404


def test_tenant_header_required_on_all_run_routes(make_client):
    c = make_client("mock")
    rid = start(c, "echo", start=False).json()["run_id"]
    bare = {"Authorization": f"Bearer {TOKEN}"}
    for headers in (bare, auth(OTHER_TENANT)):
        assert c.get(f"/runs/{rid}", headers=headers).status_code == 404
        assert c.post(f"/runs/{rid}/start", headers=headers).status_code == 404
        assert c.post(f"/runs/{rid}/cancel", headers=headers).status_code == 404
        assert c.put(f"/runs/{rid}/assets/0", content=b"\x89PNG\r\n\x1a\n" + b"0" * 10,
                     headers={**headers, "Content-Type": "image/png"}).status_code == 404


@respx.mock
def test_usage_counted_from_provider_usage(make_client, capfd):
    route = respx.post(UPSTREAM).mock(side_effect=[chat_reply(), chat_reply()])
    c = make_client("live")
    rid = start(c, "echo", {"calls": 2, "text": "SECRET-PROMPT-TEXT"}).json()["run_id"]
    body = wait(c, rid)
    assert body["status"] == "succeeded", body
    assert body["usage"] == {"prompt_tokens": 200, "completion_tokens": 40, "total_tokens": 240,
                             "llm_calls": 2, "estimated": False}
    assert route.calls[0].request.headers["Authorization"] == f"Bearer {REAL_KEY}"
    out = capfd.readouterr().out
    lines = [json.loads(l) for l in out.splitlines() if l.startswith("{")]
    usage = [l for l in lines if l.get("event") == "llm.usage"]
    finished = [l for l in lines if l.get("event") == "run.finished"]
    assert len(usage) == 2 and len(finished) == 1
    assert usage[0]["tenant_id"] == TENANT and usage[0]["run_id"] == rid and usage[0]["engine"] == "test"
    assert finished[0]["total_tokens"] == 240 and finished[0]["status"] == "succeeded"
    assert "SECRET-PROMPT-TEXT" not in out and REAL_KEY not in out


@respx.mock
def test_stream_without_usage_is_estimated(make_client):
    sse = ('data: {"choices":[{"index":0,"delta":{"content":"hello there friend"}}]}\n\n'
           'data: [DONE]\n\n')
    respx.post(UPSTREAM).mock(return_value=httpx.Response(200, text=sse, headers={"Content-Type": "text/event-stream"}))
    c = make_client("live")
    rid = start(c, "echo", {"calls": 1, "stream": True, "text": "count these words please"}).json()["run_id"]
    body = wait(c, rid)
    assert body["status"] == "succeeded", body
    assert body["usage"]["estimated"] is True and body["usage"]["total_tokens"] > 0
    assert "hello there friend" in body["result"]["replies"][0]


@respx.mock
def test_max_tokens_stops_run(make_client):
    respx.post(UPSTREAM).mock(side_effect=[chat_reply(), chat_reply(), chat_reply()])
    c = make_client("live")
    rid = start(c, "echo", {"calls": 3}, limits={"max_tokens": 150, "max_seconds": 30}).json()["run_id"]
    body = wait(c, rid)
    assert body["status"] == "stopped", body
    assert body["usage"]["llm_calls"] == 2 and body["usage"]["total_tokens"] == 240
    assert body["partial"] is True and body["result"] == {"done": 2}


def test_hung_run_is_killed_and_slot_freed(make_client):
    c = make_client("mock", grace=1.0)
    rid = start(c, "hang", limits={"max_tokens": 1000, "max_seconds": 1}).json()["run_id"]
    t0 = time.time()
    body = wait(c, rid, timeout=12)
    assert body["status"] == "stopped" and time.time() - t0 < 12
    assert body["partial"] is True and body["result"] == {"stage": 1}
    assert start(c, "echo").status_code == 202


@respx.mock
def test_upstream_error_keeps_usage_and_hides_details(make_client):
    respx.post(UPSTREAM).mock(side_effect=[chat_reply(), httpx.Response(500, text="provider exploded at llm.example.test")])
    c = make_client("live")
    r = start(c, "echo", {"calls": 2})
    body = wait(c, r.json()["run_id"])
    assert body["status"] == "failed"
    assert body["usage"]["total_tokens"] == 120 and body["usage"]["llm_calls"] == 1
    assert body["error"] == "scenario_failed" and body["partial"] is True and body["result"] == {"done": 1}
    text = json.dumps(body)
    assert REAL_KEY not in text and "llm.example.test" not in text and "exploded" not in text


def test_gateway_rejects_wrong_internal_key(make_client):
    c = make_client("mock")
    base = c.app.state.gateway_url
    r = httpx.post(f"{base}/chat/completions", json={"model": "m", "messages": []},
                   headers={"Authorization": "Bearer wrong"})
    assert r.status_code == 401
    assert c.app.state.gateway_host == "127.0.0.1"


@respx.mock
def test_mock_mode_never_calls_upstream(make_client):
    c = make_client("mock")
    rid = start(c, "echo", {"calls": 2}).json()["run_id"]
    body = wait(c, rid)
    assert body["status"] == "succeeded" and body["result"] == {"replies": ["OK", "OK"]}
    assert body["usage"]["llm_calls"] == 2
    assert len(respx.calls) == 0


def test_mock_embeddings(make_client):
    c = make_client("mock")
    base, key = c.app.state.gateway_url, c.app.state.gateway_key
    no_run = httpx.post(f"{base}/embeddings", json={"model": "e", "input": "a"}, headers={"Authorization": f"Bearer {key}"})
    assert no_run.status_code == 409  # the gateway only serves the active run
    rid = start(c, "cooperative").json()["run_id"]
    wait(c, rid, statuses={"running"})
    r = httpx.post(f"{base}/embeddings", json={"model": "e", "input": ["a", "b"]}, headers={"Authorization": f"Bearer {key}"})
    assert r.status_code == 200 and len(r.json()["data"]) == 2 and len(r.json()["data"][0]["embedding"]) == 1536
    c.post(f"/runs/{rid}/cancel", headers=auth())
    assert wait(c, rid)["usage"]["llm_calls"] == 1


def test_results_expire_after_24h(make_client):
    clock = FakeClock()
    c = make_client("mock", clock=clock)
    rid = start(c, "echo").json()["run_id"]
    wait(c, rid)
    clock.now += 23 * 3600
    assert c.get(f"/runs/{rid}", headers=auth()).status_code == 200
    clock.now += 2 * 3600
    assert c.get(f"/runs/{rid}", headers=auth()).status_code == 404


def test_created_run_waits_for_start(make_client):
    c = make_client("mock")
    a = start(c, "echo", start=False)
    b = start(c, "echo", start=False)
    assert a.status_code == 202 and b.status_code == 202
    rid = a.json()["run_id"]
    assert c.get(f"/runs/{rid}", headers=auth()).json()["status"] == "created"
    assert c.post(f"/runs/{rid}/start", headers=auth()).status_code == 202
    assert c.post(f"/runs/{rid}/start", headers=auth()).status_code == 409
    assert wait(c, rid)["status"] == "succeeded"


def test_created_run_expires_after_1h(make_client):
    clock = FakeClock()
    c = make_client("mock", clock=clock)
    rid = start(c, "echo", start=False).json()["run_id"]
    clock.now += 3601
    assert c.get(f"/runs/{rid}", headers=auth()).status_code == 404


PNG = b"\x89PNG\r\n\x1a\n" + b"\0" * 100
JPEG = b"\xff\xd8\xff\xe0" + b"\0" * 100
WEBP = b"RIFF\x00\x00\x00\x00WEBP" + b"\0" * 100


def test_assets_upload_rules(make_client):
    c = make_client("mock")
    rid = start(c, "list_assets", start=False).json()["run_id"]
    put = lambda n, data, ct: c.put(f"/runs/{rid}/assets/{n}", content=data, headers={**auth(), "Content-Type": ct})
    assert put(0, PNG, "image/png").status_code == 201
    assert put(1, JPEG, "image/jpeg").status_code == 201
    assert put(2, WEBP, "image/webp").status_code == 201
    assert put(3, b"\0" * (9 * 1024 * 1024), "image/png").status_code == 413
    assert put(3, b"MZ\x90\x00" + b"\0" * 100, "image/png").status_code == 415
    assert put(3, PNG, "application/pdf").status_code == 415
    assert put(20, PNG, "image/png").status_code == 404
    assert put(19, PNG, "image/png").status_code == 201
    c.post(f"/runs/{rid}/start", headers=auth())
    assert put(4, PNG, "image/png").status_code == 409
    body = wait(c, rid)
    assert body["result"]["assets"] == [[0, "image/png", len(PNG)], [1, "image/jpeg", len(JPEG)],
                                        [2, "image/webp", len(WEBP)], [19, "image/png", len(PNG)]]


def test_assets_total_cap_per_run(make_client):
    c = make_client("mock")
    rid = start(c, "list_assets", start=False).json()["run_id"]
    chunk = b"\x89PNG\r\n\x1a\n" + b"\0" * (8 * 1024 * 1024 - 8)
    codes = [c.put(f"/runs/{rid}/assets/{n}", content=chunk, headers={**auth(), "Content-Type": "image/png"}).status_code
             for n in range(9)]
    assert codes[:8] == [201] * 8 and codes[8] == 413


def test_cancel_running_returns_partial(make_client):
    c = make_client("mock")
    rid = start(c, "cooperative").json()["run_id"]
    wait(c, rid, statuses={"running"})
    time.sleep(0.5)
    assert c.post(f"/runs/{rid}/cancel", headers=auth()).status_code == 202
    body = wait(c, rid)
    assert body["status"] == "cancelled" and body["partial"] is True and body["result"] == {"stage": 1}
    assert c.post(f"/runs/{rid}/cancel", headers=auth()).status_code == 200


def test_cancel_created_run(make_client):
    c = make_client("mock")
    rid = start(c, "echo", start=False).json()["run_id"]
    assert c.post(f"/runs/{rid}/cancel", headers=auth()).status_code == 202
    assert c.get(f"/runs/{rid}", headers=auth()).json()["status"] == "cancelled"
    assert c.post(f"/runs/{rid}/start", headers=auth()).status_code == 409


def test_killed_child_keeps_last_partial(make_client):
    c = make_client("mock", grace=0.5)
    rid = start(c, "hang", limits={"max_tokens": 100, "max_seconds": 1}).json()["run_id"]
    body = wait(c, rid, timeout=10)
    assert body["status"] == "stopped" and body["result"] == {"stage": 1} and body["partial"] is True


def test_phase_reported(make_client):
    c = make_client("mock")
    rid = start(c, "cooperative").json()["run_id"]
    end = time.time() + 10
    while time.time() < end and c.get(f"/runs/{rid}", headers=auth()).json()["phase"] != "waiting":
        time.sleep(0.05)
    assert c.get(f"/runs/{rid}", headers=auth()).json()["phase"] == "waiting"
    c.post(f"/runs/{rid}/cancel", headers=auth())
    wait(c, rid)


def test_scenario_exception_hides_traceback(make_client, capfd):
    c = make_client("mock")
    rid = start(c, "boom").json()["run_id"]
    body = wait(c, rid)
    assert body["status"] == "failed" and body["error"] == "scenario_failed" and body["partial"] is False
    assert "sk-should-not-leak" not in json.dumps(body) and "Traceback" not in json.dumps(body)
    assert "RuntimeError" in capfd.readouterr().out


def test_child_process_never_sees_service_secrets(make_client, monkeypatch):
    monkeypatch.setenv("LLM_API_KEY", REAL_KEY)
    monkeypatch.setenv("ENGINE_SERVICE_TOKEN", TOKEN)
    monkeypatch.setenv("OPENAI_API_KEY", REAL_KEY)
    c = make_client("mock")
    body = wait(c, start(c, "env_probe").json()["run_id"])
    assert body["status"] == "succeeded" and body["result"] == {"seen": []}
