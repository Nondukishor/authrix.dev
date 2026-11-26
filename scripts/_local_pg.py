"""Self-contained disposable local PostgreSQL 17 instance for regression suites."""
import contextlib
import os
from pathlib import Path
import socket
import subprocess
import tempfile

PG_BIN = Path(os.environ.get("PG_BIN", "/opt/homebrew/opt/postgresql@17/bin"))


@contextlib.contextmanager
def disposable_postgres(db_name: str = "identity_test"):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        pg_port = s.getsockname()[1]

    with tempfile.TemporaryDirectory(prefix="identity_pg_") as tmp:
        data_dir = Path(tmp) / "data"
        log_file = Path(tmp) / "pg.log"
        subprocess.run(
            [str(PG_BIN / "initdb"), "-D", str(data_dir), "-U", "identity", "--auth=trust", "--no-locale", "-E", "UTF8"],
            check=True,
            capture_output=True,
            text=True,
        )
        subprocess.run(
            [
                str(PG_BIN / "pg_ctl"),
                "-D",
                str(data_dir),
                "-l",
                str(log_file),
                "-o",
                f"-k {tmp} -h 127.0.0.1 -p {pg_port}",
                "start",
            ],
            check=True,
            capture_output=True,
            text=True,
        )
        try:
            subprocess.run(
                [str(PG_BIN / "createdb"), "-h", "127.0.0.1", "-p", str(pg_port), "-U", "identity", db_name],
                check=True,
                capture_output=True,
                text=True,
            )

            def psql(sql: str) -> str:
                r = subprocess.run(
                    [
                        str(PG_BIN / "psql"),
                        "-h",
                        "127.0.0.1",
                        "-p",
                        str(pg_port),
                        "-U",
                        "identity",
                        "-d",
                        db_name,
                        "-v",
                        "ON_ERROR_STOP=1",
                        "-At",
                        "-c",
                        sql,
                    ],
                    check=True,
                    capture_output=True,
                    text=True,
                )
                return r.stdout.strip()

            yield f"postgres://identity@127.0.0.1:{pg_port}/{db_name}", psql
        finally:
            subprocess.run(
                [str(PG_BIN / "pg_ctl"), "-D", str(data_dir), "-m", "immediate", "stop"],
                capture_output=True,
                text=True,
            )
