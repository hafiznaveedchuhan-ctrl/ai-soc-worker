"""A sentence-ending period is not part of a DOMAIN\\user name (found by the Future AGI evals).

Before the fix, "logon: LAB\\adm-frank." masked the user as "adm-frank." (with the dot), so the
same person got a second <USER-n> token and the triage agent reported an account mismatch that
was not in the alert (eval alert EV-A021).
"""

from soc_shared.masking import MaskMap, mask_text, unmask


def test_trailing_period_gives_the_same_token() -> None:
    m = MaskMap()
    first = mask_text(r"privileges assigned to new logon: LAB\adm-frank.", m)
    second = mask_text(r"logon by LAB\adm-frank from the console", m)
    user_tok_first = first.split("\\")[1].rstrip(".")
    user_tok_second = second.split("\\")[1].split()[0]
    assert user_tok_first == user_tok_second
    assert first.endswith(".")


def test_dotted_user_names_still_mask_whole() -> None:
    m = MaskMap()
    masked = mask_text(r"by LAB\j.smith.", m)
    assert "j.smith" not in masked and "smith" not in masked
    assert unmask(masked, m) == r"by LAB\j.smith."


def test_round_trip_with_trailing_period() -> None:
    m = MaskMap()
    text = r"account LAB\alice. was locked"
    assert unmask(mask_text(text, m), m) == text
