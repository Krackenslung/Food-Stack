"""Layer rules, checked statically: controllers and services never import infrastructure.

Controllers -> Services -> ports (Protocols); ``Infrastructure/`` implements the ports and is
wired together only in ``Services/container.py`` (the composition root).
"""

import ast
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent / "backend"
FORBIDDEN = "backend.Infrastructure"
SERVICES_ALLOWED = {"container.py"}
CONTROLLERS_ALLOWED: set[str] = set()


def _imports(path: Path) -> list[tuple[int, str]]:
    found = []
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, ast.Import):
            found += [(node.lineno, alias.name) for alias in node.names]
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            found.append((node.lineno, node.module))
            found += [(node.lineno, f"{node.module}.{alias.name}") for alias in node.names]
    return found


def _violations(folder: str, allowed: set[str]) -> list[str]:
    problems = []
    for path in sorted((BACKEND / folder).glob("*.py")):
        if path.name in allowed:
            continue
        for lineno, name in _imports(path):
            if name == FORBIDDEN or name.startswith(FORBIDDEN + "."):
                problems.append(f"backend/{folder}/{path.name}:{lineno} imports {name}")
    return problems


def test_controllers_do_not_import_infrastructure():
    problems = _violations("Controllers", CONTROLLERS_ALLOWED)
    assert not problems, "Controllers must go through Services:\n" + "\n".join(problems)


def test_services_do_not_import_infrastructure_except_the_composition_root():
    problems = _violations("Services", SERVICES_ALLOWED)
    assert not problems, (
        "Services depend on ports, not Infrastructure (only container.py may):\n"
        + "\n".join(problems)
    )
