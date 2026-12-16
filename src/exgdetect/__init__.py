"""exgdetect: streaming detectors for single-channel biosignals.

demos/shared/exgdetect.js is a port with the same names and the same results.
"""

from .ecg import HeartDetector
from .eeg import AlphaDetector
from .emg import MuscleDetector, TensionTimer
from .eog import DoubleBlink, EyeDetector
from .filters import band, preprocess

__all__ = ["AlphaDetector", "DoubleBlink", "EyeDetector", "HeartDetector", "MuscleDetector", "TensionTimer",
           "band", "preprocess"]
