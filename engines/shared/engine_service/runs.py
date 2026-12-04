"""Run registry: one active run per service, each run in its own child process, results kept 24 hours."""
from __future__ import annotations

import multiprocessing as mp
import shutil
import tempfile
import threading
import time
import traceback
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

from .context import Asset, RunContext, ScenarioSpec, check_result
from .usage_log import emit

CREATED_TTL = 3600
FINISHED_TTL = 24 * 3600
FINAL = ("succeeded", "failed", "stopped", "cancelled")
ACTIVE = ("queued", "running")


@dataclass
class UsageTotals:
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    llm_calls: int = 0
    estimated: bool = False

    def as_dict(self) -> dict:
        return {"prompt_tokens": self.prompt_tokens, "completion_tokens": self.completion_tokens,
                "total_tokens": self.total_tokens, "llm_calls": self.llm_calls, "estimated": self.estimated}


@dataclass
class Run:
    run_id: str
    tenant_id: str
    scenario: str
    inputs: dict
    max_tokens: int
    max_seconds: int
    created_at: float
    workdir: Path
    status: str = "created"
    phase: str | None = None
    result: dict | None = None
    partial: bool = False
    error: str | None = None
    usage: UsageTotals = field(default_factory=UsageTotals)
    assets: dict[int, Asset] = field(default_factory=dict)
    finished_at: float | None = None
    started_mono: float | None = None
    stop_reason: str | None = None  # "cancel" | "timeout" | "budget"
    stop_event: object = None
    last_partial: dict | None = None


# Secrets the engine code must never see. The real LLM key stays with the gateway in the parent process.
SCRUBBED_ENV = ("LLM_API_KEY", "ENGINE_SERVICE_TOKEN", "OPENAI_API_KEY", "AZURE_OPENAI_KEY", "AZURE_OPENAI_API_KEY",
                "ANTHROPIC_API_KEY")


def _child_main(spec: ScenarioSpec, inputs: dict, ctx: RunContext) -> None:
    import os

    for name in SCRUBBED_ENV:
        os.environ.pop(name, None)
    conn = ctx._conn
    try:
        model = spec.inputs.model_validate(inputs)
        result = check_result(spec.run(model, ctx))
        conn.send(("result", result))
    except BaseException as e:  # report everything; the parent logs it and shows a neutral error
        conn.send(("error", f"{type(e).__name__}: {e}\n{traceback.format_exc()}"))
    finally:
        conn.close()


class RunRegistry:
    def __init__(self, engine_id: str, scenarios: dict[str, ScenarioSpec], clock: Callable[[], float],
                 stop_grace_seconds: float = 10.0):
        self.engine_id = engine_id
        self.scenarios = scenarios
        self.clock = clock
        self.grace = stop_grace_seconds
        self.lock = threading.RLock()
        self.runs: dict[str, Run] = {}
        self._mp = mp.get_context("spawn")
        self.gateway_url = ""
        self.gateway_key = ""
        self.llm_model = ""
        self.embedding_model = ""

    # ---- bookkeeping -------------------------------------------------------------------------
    def sweep(self) -> None:
        now = self.clock()
        with self.lock:
            for rid, run in list(self.runs.items()):
                expired_created = run.status == "created" and now - run.created_at > CREATED_TTL
                expired_final = run.status in FINAL and run.finished_at is not None and now - run.finished_at > FINISHED_TTL
                if expired_created or expired_final:
                    shutil.rmtree(run.workdir, ignore_errors=True)
                    del self.runs[rid]

    def get(self, run_id: str, tenant_id: str | None) -> Run | None:
        self.sweep()
        with self.lock:
            run = self.runs.get(run_id)
            return run if run is not None and tenant_id is not None and run.tenant_id == tenant_id else None

    def active(self) -> Run | None:
        with self.lock:
            return next((r for r in self.runs.values() if r.status in ACTIVE), None)

    def create(self, tenant_id: str, scenario: str, inputs: dict, max_tokens: int, max_seconds: int) -> Run:
        self.sweep()
        rid = str(uuid.uuid4())
        run = Run(run_id=rid, tenant_id=tenant_id, scenario=scenario, inputs=inputs, max_tokens=max_tokens,
                  max_seconds=max_seconds, created_at=self.clock(),
                  workdir=Path(tempfile.mkdtemp(prefix=f"run-{rid[:8]}-")))
        with self.lock:
            self.runs[rid] = run
        return run

    def discard(self, run: Run) -> None:
        with self.lock:
            self.runs.pop(run.run_id, None)
        shutil.rmtree(run.workdir, ignore_errors=True)

    # ---- usage, called by the gateway --------------------------------------------------------
    def budget_left(self, run: Run) -> bool:
        with self.lock:
            return run.stop_reason is None and run.usage.total_tokens < run.max_tokens

    def record_usage(self, run: Run, model: str, prompt: int, completion: int, estimated: bool) -> None:
        with self.lock:
            u = run.usage
            u.prompt_tokens += prompt
            u.completion_tokens += completion
            u.total_tokens += prompt + completion
            u.llm_calls += 1
            u.estimated = u.estimated or estimated
            over = u.total_tokens >= run.max_tokens
        emit("llm.usage", engine=self.engine_id, run_id=run.run_id, tenant_id=run.tenant_id, model=model,
             prompt_tokens=prompt, completion_tokens=completion, total_tokens=prompt + completion, estimated=estimated)
        if over:
            self.request_stop(run, "budget")

    def request_stop(self, run: Run, reason: str) -> None:
        with self.lock:
            if run.stop_reason is None:
                run.stop_reason = reason
            if run.stop_event is not None:
                run.stop_event.set()

    # ---- lifecycle ---------------------------------------------------------------------------
    def start(self, run: Run) -> None:
        """Caller holds the lock and has checked the run is created and the slot is free."""
        run.status = "running"
        run.started_mono = time.monotonic()
        run.stop_event = self._mp.Event()
        threading.Thread(target=self._supervise, args=(run,), daemon=True, name=f"run-{run.run_id[:8]}").start()

    def cancel(self, run: Run) -> int:
        with self.lock:
            if run.status in FINAL:
                return 200
            if run.status == "created":
                run.status = "cancelled"
                run.finished_at = self.clock()
                shutil.rmtree(run.workdir, ignore_errors=True)
                return 202
        self.request_stop(run, "cancel")
        return 202

    def _supervise(self, run: Run) -> None:
        parent, child = self._mp.Pipe(duplex=False)
        spec = self.scenarios[run.scenario]
        ctx = RunContext(run_id=run.run_id, tenant_id=run.tenant_id, llm_base_url=self.gateway_url,
                         llm_api_key=self.gateway_key, llm_model=self.llm_model, embedding_model=self.embedding_model,
                         workdir=run.workdir, assets=[run.assets[n] for n in sorted(run.assets)],
                         _conn=child, _stop=run.stop_event)
        proc = self._mp.Process(target=_child_main, args=(spec, run.inputs, ctx), daemon=True)
        proc.start()
        child.close()
        got_result, got_error, kill_at = None, None, None
        deadline = run.started_mono + run.max_seconds

        def handle(msg) -> None:
            nonlocal got_result, got_error
            kind, value = msg
            with self.lock:
                if kind == "phase":
                    run.phase = value
                elif kind == "partial":
                    run.last_partial = value
                elif kind == "result":
                    got_result = value
                elif kind == "error":
                    got_error = value

        while True:
            try:
                if parent.poll(0.05):
                    handle(parent.recv())
                    if got_result is not None or got_error is not None:
                        break
                    continue
            except (EOFError, OSError):
                break
            now = time.monotonic()
            if now > deadline and run.stop_reason is None:
                self.request_stop(run, "timeout")
            if run.stop_reason is not None and kill_at is None:
                kill_at = now + self.grace
            if kill_at is not None and now > kill_at:
                break
            if not proc.is_alive() and not parent.poll(0):
                break
        if proc.is_alive():
            proc.join(0.5)
        if proc.is_alive():
            proc.kill()
            proc.join(2)
        parent.close()
        self._finish(run, got_result, got_error)

    def _finish(self, run: Run, result: dict | None, error: str | None) -> None:
        with self.lock:
            if run.stop_reason is not None:
                run.status = "cancelled" if run.stop_reason == "cancel" else "stopped"
                run.result = result if result is not None else run.last_partial
                run.partial = run.result is not None
            elif result is not None:
                run.status, run.result, run.partial = "succeeded", result, False
            else:
                run.status, run.error = "failed", "scenario_failed"
                run.result = run.last_partial
                run.partial = run.result is not None
            run.finished_at = self.clock()
            duration_ms = int((time.monotonic() - (run.started_mono or time.monotonic())) * 1000)
            usage = run.usage.as_dict()
        if error is not None:
            emit("run.error", engine=self.engine_id, run_id=run.run_id, tenant_id=run.tenant_id, detail=error)
        emit("run.finished", engine=self.engine_id, run_id=run.run_id, tenant_id=run.tenant_id, scenario=run.scenario,
             status=run.status, stop_reason=run.stop_reason, duration_ms=duration_ms, **usage)
        shutil.rmtree(run.workdir, ignore_errors=True)
