"""
Keyword matching shared by the news spider and pipeline.

Rules (case is ignored):
  tibet        whole word only: matches "Tibet", not "Tibetan"
  himalaya*    * at the end = any ending: "Himalaya", "Himalayas", "Himalayan"
  dalai lama   phrases work; any spacing between the words
  U-Tsang      hyphens and other punctuation are matched literally
"""
import re


def compile_keyword(kw: str) -> re.Pattern:
    kw = kw.strip()
    wildcard = kw.endswith("*")
    core = kw.rstrip("*").strip()
    words = [re.escape(w) for w in core.split()]
    pattern = r"(?<!\w)" + r"\s+".join(words) + (r"\w*" if wildcard else r"(?!\w)")
    return re.compile(pattern, re.IGNORECASE)


def load_keywords(conn) -> list[tuple[str, re.Pattern]]:
    rows = conn.execute("SELECT keyword FROM keywords WHERE active ORDER BY keyword").fetchall()
    return [(kw, compile_keyword(kw)) for (kw,) in rows if kw and kw.strip("* ")]


def find_matches(text: str, keywords: list[tuple[str, re.Pattern]]) -> list[str]:
    return [kw for kw, rx in keywords if rx.search(text)]


def google_query(keywords: list[tuple[str, re.Pattern]]) -> str:
    """Builds the keyword part of a Google News search: (tibet OR "dalai lama" OR himalaya ...)."""
    terms = []
    for kw, _ in keywords:
        term = kw.rstrip("*").strip()
        terms.append(f'"{term}"' if (" " in term or "-" in term) else term)
    return "(" + " OR ".join(terms) + ")" if terms else ""
