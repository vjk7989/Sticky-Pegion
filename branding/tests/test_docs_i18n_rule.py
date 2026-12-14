"""Doc-consistency checks for the fork's i18n rules (ADR-006, ADR-013).

Run: python -m unittest branding.tests.test_docs_i18n_rule -v
"""

import os
import re
import unittest

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))

SIX_DOCS = [
    ".claude/skills/translate-i18n/SKILL.md",
    ".cursor/cursor.md",
    "docs/codebase-map/server.md",
    "i18n/AGENTS.md",
    "i18n/README.md",
    "server/AGENTS.md",
]
EXTRA_DOCS = ["AGENTS.md", "webapp/AGENTS.md", "CLAUDE.md"]

_BLOCK_START = re.compile(r"^\s*(?:[-*+]\s|\d+[.)]\s|#|\||```|>)")
_SENT_SPLIT = re.compile(r"(?<=[.!?])\s+(?=[A-Z`(\[*_\"'])")

NON_EN = re.compile(
    r"non-english|other locales?\b|other locales'|another locale|"
    r"every other catalog|other languages?'? catalogs?",
    re.I,
)
RESTRICT = re.compile(r"\bonly\b|\bnever\b|\bunless\b|\bexcept\b|no exceptions", re.I)
TRANSLATION = re.compile(r"translations/|translation run", re.I)
# Freedom-granting wording ("may be edited by script"); "only X may change" stays restrictive.
PERMISSIVE = re.compile(r"\b(?:may|can) be (?:edited|changed)\b|\bmay edit any\b", re.I)
CI_FAILS = re.compile(r"\bci\b[^.;]{0,20}\b(?:fails?|rejects?|blocks?)\b|\bfails? ci\b", re.I)

MAKE_EXTRACT = re.compile(r"make\s+i18n-extract", re.I)
NEG_BEFORE_EXTRACT = re.compile(
    r"\b(?:never|not|don't|do not|avoid|no longer)\b(?:\W+\w+){0,4}?\W+make\s+i18n-extract",
    re.I,
)
FORK = re.compile(r"\bfork\b", re.I)


def strip_md(text):
    """Drop backticks and emphasis markers, keep path globs like translations/*."""
    text = text.replace("`", "")
    text = re.sub(r"\*\*|__", "", text)
    text = re.sub(r"(?<![/\w])[*_](?=\w)|(?<=\w)[*_](?![\w/])", "", text)
    return text


def blocks(text):
    """Yield (first_line_no, joined_text) for paragraphs / list items.

    Wrapped lines of the same paragraph are joined so a phrase split across a
    line wrap still matches.
    """
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    cur, start = [], None
    for no, line in enumerate(text.split("\n"), 1):
        if not line.strip():
            if cur:
                yield start, " ".join(cur)
            cur, start = [], None
            continue
        if cur and _BLOCK_START.match(line):
            yield start, " ".join(cur)
            cur, start = [], None
        if start is None:
            start = no
        cur.append(line.strip())
    if cur:
        yield start, " ".join(cur)


def sentences(text):
    """Yield (line_no, sentence) with Markdown stripped and whitespace collapsed."""
    for no, block in blocks(text):
        clean = re.sub(r"\s+", " ", strip_md(block))
        for s in _SENT_SPLIT.split(clean):
            if s.strip():
                yield no, s.strip()


def clauses(sentence):
    return [c for c in re.split(r"[;:]", sentence) if c.strip()]


def read(rel):
    with open(os.path.join(REPO, rel), encoding="utf-8") as f:
        return f.read()


def doc_sentences(rel):
    return [(f"{rel}:{no}", s) for no, s in sentences(read(rel))]


def docs_in_scope():
    out = list(SIX_DOCS)
    for rel in EXTRA_DOCS:
        path = os.path.join(REPO, rel)
        if os.path.exists(path) and re.search(r"i18n|translation|locale", read(rel), re.I):
            out.append(rel)
    return out


# --- checkers (pure, unit-tested below) --------------------------------------

def restricts_non_english(sentence):
    """AC1: only translations/* (or a translation run) may change other catalogs."""
    for c in clauses(sentence):
        if NON_EN.search(c) and RESTRICT.search(c) and TRANSLATION.search(c) and not PERMISSIVE.search(c):
            return True
    return False


def ci_fails_non_english(sentence):
    """AC1: CI fails a branch that changes a non-English catalog."""
    for c in clauses(sentence):
        if NON_EN.search(c) and CI_FAILS.search(c) and not PERMISSIVE.search(c):
            return True
    # "... non-English catalogs, and CI fails one that changes them" spans a comma
    return bool(NON_EN.search(sentence) and CI_FAILS.search(sentence)
                and re.search(r"changes? (?:them|one|it)\b", sentence, re.I)
                and not PERMISSIVE.search(sentence))


def bad_make_extract(sentence):
    """AC3: a `make i18n-extract` mention that is not a 'do not, in this fork' one."""
    n_mentions = len(MAKE_EXTRACT.findall(sentence))
    if not n_mentions:
        return False
    n_negated = len(NEG_BEFORE_EXTRACT.findall(sentence))
    return n_negated < n_mentions or not FORK.search(sentence)


def baseline_reserved(sentence):
    """AC2: baseline.json described as reserved for translation runs."""
    return bool(re.search(r"baseline\.json", sentence, re.I)
                and TRANSLATION.search(sentence)
                and re.search(r"\bonly\b|reserved|anywhere but|\bfails?\b", sentence, re.I))


def edits_en_json_directly(sentence, path_re):
    return bool(re.search(r"\bedit\b", sentence, re.I)
                and re.search(path_re, sentence, re.I)
                and re.search(r"\bdescription\b", sentence, re.I))


# --- doc assertions -----------------------------------------------------------

class DocsI18nRuleTest(unittest.TestCase):

    def _violations(self, pred):
        hits = []
        for rel in docs_in_scope():
            for loc, s in doc_sentences(rel):
                if pred(s):
                    hits.append(f"{loc}: {s[:200]}")
        return hits

    def test_ac1_no_translations_only_rule_for_non_english(self):
        hits = self._violations(restricts_non_english)
        self.assertEqual(hits, [], "AC1: sentences restricting non-English catalogs to translation runs:\n"
                         + "\n".join(hits))

    def test_ac1_no_ci_fails_on_non_english_change(self):
        hits = self._violations(ci_fails_non_english)
        self.assertEqual(hits, [], "AC1: sentences saying CI fails a non-English catalog change:\n"
                         + "\n".join(hits))

    def test_ac2_baseline_still_reserved(self):
        for rel in ("i18n/README.md", "i18n/AGENTS.md", ".claude/skills/translate-i18n/SKILL.md"):
            with self.subTest(doc=rel):
                found = [loc for loc, s in doc_sentences(rel) if baseline_reserved(s)]
                self.assertTrue(found, f"AC2: {rel}: no sentence reserves baseline.json for translation runs")

    def test_ac3_no_make_i18n_extract_instruction(self):
        hits = self._violations(bad_make_extract)
        self.assertEqual(hits, [], "AC3: `make i18n-extract` mentioned without 'do not ... in this fork':\n"
                         + "\n".join(hits))

    def test_ac4_webapp_npm_extract_kept(self):
        found = [loc for loc, s in doc_sentences("i18n/README.md")
                 if re.search(r"npm run i18n-extract", s, re.I) and re.search(r"webapp", s, re.I)]
        self.assertTrue(found, "AC4: i18n/README.md lost the webapp `npm run i18n-extract` instruction")

    def test_ac5_server_agents_edit_en_json_directly(self):
        found = [loc for loc, s in doc_sentences("server/AGENTS.md")
                 if edits_en_json_directly(s, r"i18n/en\.json") and re.search(r"\bdirectly\b", s, re.I)]
        self.assertTrue(found, "AC5: server/AGENTS.md: no sentence says to edit i18n/en.json directly "
                               "keeping description")

    def test_ac6_codebase_map_recipe_matches(self):
        found = [loc for loc, s in doc_sentences("docs/codebase-map/server.md")
                 if edits_en_json_directly(s, r"server/i18n/en\.json")
                 and MAKE_EXTRACT.search(s) and not bad_make_extract(s)]
        self.assertTrue(found, "AC6: docs/codebase-map/server.md recipe does not say: edit server/i18n/en.json "
                               "(with description), never make i18n-extract in this fork")


# --- checker edge cases --------------------------------------------------------

class CheckerEdgeCaseTest(unittest.TestCase):

    def _sents(self, text):
        return [s for _, s in sentences(text)]

    def test_phrase_split_across_line_wrap(self):
        text = "Only a `translations/*` branch may change\nnon-English catalogs.\n"
        self.assertTrue(any(restricts_non_english(s) for s in self._sents(text)))

    def test_crlf_and_line_numbers(self):
        text = "Intro.\r\n\r\nDo run `make\r\ni18n-extract` now.\r\n"
        got = [(no, s) for no, s in sentences(text) if bad_make_extract(s)]
        self.assertEqual(len(got), 1)
        self.assertEqual(got[0][0], 3)

    def test_case_insensitive(self):
        self.assertTrue(restricts_non_english("ONLY a TRANSLATIONS/* branch may change NON-ENGLISH catalogs"))
        self.assertTrue(bad_make_extract("RUN MAKE I18N-EXTRACT."))

    def test_markdown_emphasis_and_backticks(self):
        s = self._sents("**Only** a `translations/*` branch changes _non-English_ catalogs.")
        self.assertTrue(restricts_non_english(s[0]))
        self.assertIn("translations/*", s[0])

    def test_never_run_is_allowed(self):
        self.assertFalse(bad_make_extract("Never run `make i18n-extract` in this fork."))
        self.assertFalse(bad_make_extract("Do not run make i18n-extract (in this fork it drops ids)."))
        self.assertFalse(bad_make_extract(strip_md("(never `make i18n-extract` in this fork: it drops ids)")))

    def test_run_without_negation_is_violation(self):
        self.assertTrue(bad_make_extract(strip_md("Run `make i18n-extract` after editing.")))
        self.assertTrue(bad_make_extract("`make i18n-extract` preserves it."))

    def test_negation_elsewhere_in_sentence_does_not_excuse(self):
        self.assertTrue(bad_make_extract("Run make i18n-extract, never edit by hand in this fork."))

    def test_negation_without_fork_is_violation(self):
        self.assertTrue(bad_make_extract("Never run make i18n-extract."))

    def test_permissive_clause_not_flagged(self):
        s = ("Other locales' catalogs may be edited by the branding scripts; only baseline.json "
             "is reserved for translation runs on a translations/* branch.")
        self.assertFalse(restricts_non_english(s))
        self.assertFalse(ci_fails_non_english(s))
        self.assertTrue(baseline_reserved(s))

    def test_old_skill_wording_flagged(self):
        s = ("only such a branch may change non-English catalogs, and CI fails one that changes "
             "them from anywhere else.")
        self.assertTrue(ci_fails_non_english(s))

    def test_old_cursor_wording_flagged(self):
        self.assertTrue(restricts_non_english(
            "Never edit another locale's catalog unless you are doing a translation run."))

    def test_empty_input(self):
        self.assertEqual(list(sentences("")), [])
        self.assertEqual(list(sentences("\r\n\r\n")), [])
        self.assertFalse(bad_make_extract(""))
        self.assertFalse(restricts_non_english(""))

    def test_filename_dots_do_not_split(self):
        self.assertEqual(len(self._sents("Edit server/i18n/en.json and rebrand_text.py together.")), 1)

    def test_list_items_are_separate_blocks(self):
        text = "- Never run make i18n-extract in this fork.\n- Run make i18n-extract.\n"
        got = [no for no, s in sentences(text) if bad_make_extract(s)]
        self.assertEqual(got, [2])


if __name__ == "__main__":
    unittest.main()
