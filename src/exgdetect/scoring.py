"""Compare detector events with ground truth."""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class Score:
    """Counts and latencies; scores of several recordings can be added."""

    hits: int = 0
    missed: int = 0
    false: int = 0
    latencies: list[float] = field(default_factory=list)
    seconds: float = 0.0

    def __add__(self, other: "Score") -> "Score":
        return Score(self.hits + other.hits, self.missed + other.missed, self.false + other.false,
                     self.latencies + other.latencies, self.seconds + other.seconds)

    @property
    def precision(self) -> float | None:
        found = self.hits + self.false
        return self.hits / found if found else None

    @property
    def recall(self) -> float | None:
        real = self.hits + self.missed
        return self.hits / real if real else None

    @property
    def false_per_minute(self) -> float:
        return self.false / (self.seconds / 60) if self.seconds else 0.0

    def latency(self, share: float = 0.5) -> float | None:
        """Latency quantile in seconds: 0.5 is the median, 0.95 the 95th percentile."""
        if not self.latencies:
            return None
        ordered = sorted(self.latencies)
        return ordered[min(len(ordered) - 1, int(share * len(ordered)))]


def match(truth: list[float], found: list[tuple[float, float]], before: float, after: float,
          seconds: float = 0.0) -> Score:
    """Pair each true time with at most one event.

    ``found`` holds (time compared with the truth, time of detection). An event
    matches when it lies from ``before`` s ahead of the true time to ``after`` s
    past it. Latency is detection time minus true time.
    """
    left = sorted(found)
    score = Score(seconds=seconds)
    for real in sorted(truth):
        near = [f for f in left if -before <= f[0] - real <= after]
        if near:
            best = min(near, key=lambda f: abs(f[0] - real))
            left.remove(best)
            score.hits += 1
            score.latencies.append(best[1] - real)
        else:
            score.missed += 1
    score.false = len(left)
    return score
