"""Supported content languages. Neutral module: controllers and repositories both use it."""

LANGS = ("en", "es")


def lang_of(lang: str | None) -> str:
    return lang if lang in LANGS else "en"
