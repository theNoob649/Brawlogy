"""Display-name filter for multiplayer rooms.

Answers never need filtering: only answers from the curated packs are
accepted, and other players only ever see accepted answers.

The word lists are ROT13-encoded so the source isn't a wall of slurs.
"""

import codecs
import re
import unicodedata

_STRONG = codecs.decode("shpx shx spx fuvg ovgpu phag avttre avttn avtn snttbg sntbg ergneq juber fyhg cravf intvan cbea uvgyre anmv xvxr jrgonpx genaal gjng jnax wvmm nffubyr onfgneq qvyqb oybjwbo unaqwbo zbyrfg crqbcuvyr crqbsvyr xxx ornare arteb ubeal phzfubg zvys obyybpx oryyraq enturnq gbjryurnq xvyylbhefrys pbpxfhpxre zbgures qvpxurnq fuvgurnq ahgfnpx fpebghz grfgvpyr pyvgbevf betnfz rerpgvba obare ubbxre fxnax qbhpur gvggl obbof encvfg vaprfg orfgvnyvgl fjnfgvxn wvunq", "rot13").split()
_WORDS = set(codecs.decode("snt qvpx pbpx chffl encr fcvp puvax qlxr phz nany nahf nff gvgf gvg pbba tbbx ubzb frk frkl cevpx abapr cnxv crqb obbo nefr cvff fynt gbffre jbt wnc tnl yrfob dhrre avt ahqr ahqrf anxrq xlf vfvf urvy", "rot13").split())

_LEET = str.maketrans({"0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b",
                       "@": "a", "$": "s", "!": "i", "|": "i", "+": "t"})
NAME_RE = re.compile(r"^[A-Za-z0-9 _.\-]{3,12}$")


def _collapse(s):
    return re.sub(r"(.)\1+", r"\1", s)


_STRONG_C = [c for c in (_collapse(w) for w in _STRONG) if len(c) >= 4]
_WORDS_C = {_collapse(w) for w in _WORDS}


def is_rude(text):
    raw = unicodedata.normalize("NFKD", str(text)).encode("ascii", "ignore").decode()
    spaced = re.sub(r"([a-z])([A-Z])", r"\1 \2", raw).lower().translate(_LEET)
    squashed = re.sub(r"[^a-z]", "", spaced)
    collapsed = _collapse(squashed)
    if any(w in squashed for w in _STRONG) or any(w in collapsed for w in _STRONG_C):
        return True
    tokens = [t for t in re.split(r"[^a-z]+", spaced) if t] + [squashed]
    return any(t in _WORDS or _collapse(t) in _WORDS_C for t in tokens)


def clean_name(name):
    """Return (name, None) or (None, error message)."""
    name = re.sub(r"\s+", " ", str(name or "")).strip()
    if not NAME_RE.match(name):
        return None, "Names are 3-12 letters, numbers, spaces or - _ ."
    if is_rude(name):
        return None, "Pick a different name."
    return name, None
