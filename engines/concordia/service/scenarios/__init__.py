"""Concordia engine service scenarios. The engines scaffold loads SCENARIOS (see the engines design, "Contract additions
for the research adapters"). Importable on its own too, so the scenario tests run before the scaffold exists."""

from .idea_test import IdeaTestInputs, idea_test

try:  # The scaffold's ScenarioSpec, once engines/shared is in place.
  from engine_service import ScenarioSpec  # type: ignore[import-not-found]
  SCENARIOS = {"idea_test": ScenarioSpec(run=idea_test, inputs=IdeaTestInputs)}
except ImportError:  # pragma: no cover - before the scaffold lands
  SCENARIOS = {"idea_test": {"run": idea_test, "inputs": IdeaTestInputs}}

__all__ = ["SCENARIOS", "IdeaTestInputs", "idea_test"]
