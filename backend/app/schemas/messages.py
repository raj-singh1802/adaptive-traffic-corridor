from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class Command(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Reset(Command):
    seed: int = 42


class RushHour(Command):
    direction: Literal["EB", "WB", "NB", "SB"] = "EB"
    duration_s: int = Field(600, ge=30, le=3600)


class BlockJunction(Command):
    junction_id: str = "J5"
    direction: Literal["EB", "WB", "NB", "SB"] = "EB"
    duration_s: int = Field(120, ge=10, le=600)


class Speed(Command):
    speed: Literal[1, 2, 4] = 1


class Ambulance(Command):
    entry: str = "W2"
    exit: str = "E2"
