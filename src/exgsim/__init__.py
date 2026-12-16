"""exgsim: a simulator for the PiEEG EasyEXG single-channel biosignal board."""

from .engine import Simulator
from .signals import MODES

__all__ = ["Simulator", "MODES"]
__version__ = "0.1.0"
