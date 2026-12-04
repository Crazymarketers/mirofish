"""Ad test inputs, as the app's TinyTroupe adapter sends them (modules/research/adapters/tinytroupe.ts).

Validated by the engine service at POST /runs (422 on failure). Limits match the app's AdTestInputsSchema.
"""
from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Ad(Strict):
    id: str = Field(pattern=r"^[A-Za-z0-9_-]{1,40}$")
    name: str = Field(min_length=1, max_length=80)
    format: Literal["image", "video_script", "text"]
    headline: Optional[str] = Field(default=None, max_length=150)
    body: Optional[str] = Field(default=None, max_length=1500)
    offer: Optional[str] = Field(default=None, max_length=300)
    cta: Optional[str] = Field(default=None, max_length=60)
    script: Optional[str] = Field(default=None, max_length=4000)
    asset: Optional[int] = Field(default=None, ge=0, le=19)

    @model_validator(mode="after")
    def _has_content(self) -> "Ad":
        if self.format == "image" and self.asset is None:
            raise ValueError("an image ad needs its asset")
        if not (self.headline or self.body or self.script or self.asset is not None):
            raise ValueError("an ad needs something to judge")
        return self


class Audience(Strict):
    description: str = Field(min_length=1, max_length=1000)
    industries: list[str] = Field(default_factory=list, max_length=10)
    company_sizes: list[str] = Field(default_factory=list, max_length=6)
    locations: list[str] = Field(default_factory=list, max_length=10)
    job_titles: list[str] = Field(default_factory=list, max_length=15)


class PersonaRecord(Strict):
    id: str = Field(min_length=1, max_length=60)
    role: str = Field(min_length=1, max_length=120)
    demographics: Optional[str] = Field(default=None, max_length=300)
    income: Optional[str] = Field(default=None, max_length=80)
    needs: list[str] = Field(default_factory=list, max_length=8)
    habits: list[str] = Field(default_factory=list, max_length=8)
    objections: list[str] = Field(default_factory=list, max_length=8)
    segment: Optional[str] = Field(default=None, max_length=120)
    evidenceIds: list[str] = Field(default_factory=list, max_length=20)


class AdTestInputs(Strict):
    brief: str = Field(max_length=4000)
    audience: Audience
    goal: Literal["clicks", "sign_ups", "purchases"]
    ads: list[Ad] = Field(min_length=2, max_length=20)
    brand: Optional[str] = Field(default=None, max_length=1500)
    competitors: list[str] = Field(default_factory=list, max_length=5)
    segments: list[str] = Field(default_factory=list, max_length=6)
    persona_count: int = Field(default=20, ge=10, le=50)
    group_size: int = Field(default=5, ge=4, le=6)
    rounds: int = Field(default=2, ge=1, le=3)
    personas: Optional[list[PersonaRecord]] = Field(default=None, max_length=50)

    @model_validator(mode="after")
    def _unique_ids(self) -> "AdTestInputs":
        ids = [a.id.lower() for a in self.ads]
        if len(set(ids)) != len(ids):
            raise ValueError("each ad needs its own id")
        return self
