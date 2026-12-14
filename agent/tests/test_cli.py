import pytest

from blackbox_agent import __version__
from blackbox_agent.__main__ import main


def test_version_flag_prints_version(capsys: pytest.CaptureFixture[str]) -> None:
    with pytest.raises(SystemExit) as exc:
        main(["--version"])
    assert exc.value.code == 0
    assert __version__ in capsys.readouterr().out


def test_no_arguments_exits_cleanly() -> None:
    assert main([]) == 0
