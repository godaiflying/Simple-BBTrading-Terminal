"""Fails if any function in southerly/ was never run by the tests. Reads coverage's JSON report.

A total can stay above the floor while a new function has no test at all. This cannot.
"""

import json
import sys
from pathlib import Path


def untested(report: dict) -> list[str]:
    return [
        f"{path}:{part['start_line']} {name}"
        for path, file in report["files"].items()
        for name, part in file.get("functions", {}).items()
        if name and part["summary"]["num_statements"] and not part["summary"]["covered_lines"]
    ]


def main(path: str) -> int:
    missing = untested(json.loads(Path(path).read_text()))
    for line in missing:
        print(f"No test runs {line}")
    print(f"{len(missing)} functions without a test" if missing else "Every function is run by a test")
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
