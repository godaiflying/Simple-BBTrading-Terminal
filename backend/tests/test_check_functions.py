"""The check that every function has a test must itself notice one that does not."""

import json

from check_functions import main, untested


def report(covered_lines):
    summary = {"num_statements": 2, "covered_lines": covered_lines}
    empty = {"num_statements": 0, "covered_lines": 0}
    functions = {
        "size": {"start_line": 7, "summary": summary},
        "Protocol.method": {"start_line": 3, "summary": empty},  # nothing in it to run
        "": {"start_line": 1, "summary": {"num_statements": 9, "covered_lines": 0}},  # the module itself
    }
    return {"files": {"southerly/a.py": {"functions": functions}, "southerly/b.py": {}}}


def test_names_only_functions_that_never_ran():
    assert untested(report(0)) == ["southerly/a.py:7 size"]
    assert untested(report(1)) == []


def test_the_exit_code_fails_the_build(tmp_path, capsys):
    path = tmp_path / "coverage.json"
    path.write_text(json.dumps(report(0)))
    assert main(str(path)) == 1
    assert "No test runs southerly/a.py:7 size" in capsys.readouterr().out
    path.write_text(json.dumps(report(2)))
    assert main(str(path)) == 0
