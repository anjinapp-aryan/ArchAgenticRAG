"""Why a hybrid run does not reproduce: equal RRF scores (docs/REPRODUCIBILITY-EXP02.md).

Recomputes Qdrant's RRF from the two branch rankings, so every difference between a recorded
server run and a rebuilt index can be classified as a tie or not, and the metrics' range over
all valid tie orders can be stated. Reads recorded runs; writes nothing into them.
"""

from __future__ import annotations

import itertools
from collections import defaultdict

PLACES = 9  # scores equal to this many decimals are a tie


def rrf_scores(branches: list[list[str]]) -> dict[str, float]:
    """Qdrant's default RRF: the sum over branches of 1 / (rank0 + 2)."""
    scores: dict[str, float] = defaultdict(float)
    for ranking in branches:
        for rank, chunk_id in enumerate(ranking):
            scores[chunk_id] += 1 / (rank + 2)
    return dict(scores)


def tie_groups(scores: dict[str, float]) -> list[list[str]]:
    """Chunks grouped by equal score, best group first."""
    groups: dict[float, list[str]] = defaultdict(list)
    for chunk_id, value in scores.items():
        groups[round(value, PLACES)].append(chunk_id)
    return [sorted(groups[value]) for value in sorted(groups, reverse=True)]


def valid_top_k(scores: dict[str, float], k: int) -> list[list[str]]:
    """Every top-``k`` list that some tie order produces."""
    used, size = [], 0
    for group in tie_groups(scores):
        if size >= k:
            break
        used.append(group)
        size += len(group)
    lists = {tuple(itertools.chain.from_iterable(order))[:k] for order in itertools.product(*map(itertools.permutations, used))}
    return [list(item) for item in sorted(lists)]


def classify(recorded: list[str], rebuilt: list[str], scores: dict[str, float], k: int) -> str:
    """``identical``, ``tie`` (both lists are valid tie orders) or ``unexplained``."""
    if recorded == rebuilt:
        return "identical"
    valid = valid_top_k(scores, k)
    return "tie" if recorded in valid and rebuilt in valid else "unexplained"
