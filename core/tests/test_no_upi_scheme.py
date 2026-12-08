from pathlib import Path

EXCLUDED_DIRS = {
    ".git",
    "node_modules",
    ".venv",
    "dist",
    "__pycache__",
    ".pytest_cache",
    "test-results",
    "playwright-report",
    "blob-report",
}

TEXT_SUFFIXES = {
    ".md",
    ".py",
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".mjs",
    ".cjs",
    ".json",
    ".html",
    ".css",
    ".yaml",
    ".yml",
    ".toml",
    ".txt",
    ".sh",
    ".ps1",
}


def test_repo_contains_no_real_upi_deep_link():
    root = Path(__file__).resolve().parents[2]
    needle = "upi:" + "//"
    hits: list[str] = []
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        if any(part in EXCLUDED_DIRS for part in path.parts):
            continue
        if path.suffix.lower() not in TEXT_SUFFIXES:
            continue
        try:
            text = path.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        if needle in text.lower():
            hits.append(str(path.relative_to(root)))
    assert hits == [], f"real UPI deep-link scheme found in: {hits}"
