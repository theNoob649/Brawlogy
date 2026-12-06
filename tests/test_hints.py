"""Fizzle reasons: an answer worded a bit wrong names the listed one."""
from conftest import FAKE_REASON, prompt_by_text

from brawlogy import content, judge


def updates():
    return prompt_by_text("Name a Minecraft update")


def test_near_miss_names_the_answer():
    p = updates()
    for typed in ("Take to the Skies", "take to the skys", "Bundles of Courage"):
        assert p.match(typed)[0] is None
    assert judge.reason(p, "Take to the Skies") == "Not quite. Did you mean Chase the Skies?"
    assert judge.reason(p, "take to the skys") == "Not quite. Did you mean Chase the Skies?"
    assert judge.reason(p, "Bundles of Courage") == "Not quite. Did you mean Bundles of Bravery?"


def test_near_miss_beats_the_ai_reason():
    p = updates()
    for typed in ("Take to the Skies", "Quite Unrelated Words"):  # as if the AI said no
        judge._verdicts[(p.id, content.normalize(typed))] = (False, "", FAKE_REASON)
    assert judge.reason(p, "Take to the Skies").startswith("Not quite. Did you mean")
    assert judge.reason(p, "Quite Unrelated Words") == FAKE_REASON


def test_one_word_never_digs_up_an_answer():
    p = updates()
    for typed in ("Skies", "Bravery", "Chase"):
        assert judge.near(p, typed) is None
        assert "Did you mean" not in judge.reason(p, typed)


def test_hinted_answer_still_casts():
    p = updates()
    a = judge.near(p, "Take to the Skies")
    assert p.match(a.name)[0] is a
