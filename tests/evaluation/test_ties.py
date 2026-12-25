from __future__ import annotations

from archagenticrag.evaluation.ties import classify, rrf_scores, tie_groups, valid_top_k

# dense a, b ; sparse c, b  ->  b = 1/3 + 1/3, a = c = 1/2
SCORES = rrf_scores([["a", "b"], ["c", "b"]])


def test_rrf_scores_and_groups():
    assert SCORES["a"] == SCORES["c"] == 0.5
    assert tie_groups(SCORES) == [["b"], ["a", "c"]]


def test_valid_top_k_covers_both_sides_of_a_tie_at_the_cut():
    assert valid_top_k(SCORES, 2) == [["b", "a"], ["b", "c"]]


def test_classify():
    assert classify(["b", "a"], ["b", "a"], SCORES, 2) == "identical"
    assert classify(["b", "a"], ["b", "c"], SCORES, 2) == "tie"
    assert classify(["a", "b"], ["b", "c"], SCORES, 2) == "unexplained"
