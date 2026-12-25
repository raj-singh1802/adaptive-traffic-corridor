import argparse
import json

from app.core.config import Config
from app.simulation.engine import World
from app.simulation.fixed_timer import FixedTimer
from app.simulation.max_pressure import MaxPressure
from app.simulation.spawner import Spawner


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--ticks", type=int, default=3600)
    parser.add_argument("--controller", choices=("fixed", "max_pressure"), default="fixed")
    args = parser.parse_args()

    cfg = Config()
    controller = FixedTimer(cfg) if args.controller == "fixed" else MaxPressure(cfg)
    world = World(cfg, controller)
    spawner = Spawner(cfg, args.seed)

    for t in range(args.ticks):
        world.step(t, spawner.step(t))

    print(json.dumps(world.summary()))


if __name__ == "__main__":
    main()
