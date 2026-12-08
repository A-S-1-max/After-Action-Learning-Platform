#!/usr/bin/env python3
"""Builds one SQL script that runs the AALP permission tests inside a transaction
that is always rolled back. It ends with an error on purpose: the error text is the
test report, and the error guarantees nothing is saved.

  python3 scripts/build-test-sql.py          new project: installer + tests
  python3 scripts/build-test-sql.py --live 0.1.2   existing install: named pending upgrades + tests

Writes /tmp/aalp-test.sql. Paste it into the Supabase SQL editor (or run with psql)."""
import pathlib, re, sys

root = pathlib.Path(__file__).resolve().parent.parent


def strip_txn(sql: str) -> str:
    sql = re.sub(r"(?m)^begin;\s*$", "", sql, count=1)
    return sql[: sql.rindex("commit;")]


if "--live" in sys.argv:
    # Name the upgrades that are not installed yet, e.g. --live 0.1.2
    wanted = [a for a in sys.argv[1:] if a != "--live"]
    parts = []
    for version in wanted:
        f = root / "supabase/install/upgrades" / f"{version}.sql"
        body = strip_txn(f.read_text())
        body = body.split("-- @@" + version + "@@", 1)[1].split("-- @@end@@", 1)[0]
        parts.append(f"-- upgrade {version}\n" + body)
    body = "\n".join(parts)
else:
    body = strip_txn((root / "supabase/install/aalp_install.sql").read_text())

tests = (root / "supabase/tests/permissions_test.sql").read_text()
report = """
do $$
declare r text; failed int;
begin
  select count(*) filter (where not pass) into failed from t_results;
  select string_agg(n || '. ' || case when pass then 'PASS' else 'FAIL' end || ' — ' || test || coalesce(' (' || detail || ')', ''), E'\\n' order by n) into r from t_results;
  raise exception E'AALP TEST REPORT (% failed, everything rolled back)\\n%', failed, r;
end $$;
"""
out = "begin;\n" + body + "\n" + tests + report
pathlib.Path("/tmp/aalp-test.sql").write_text(out)
print(f"Wrote /tmp/aalp-test.sql ({len(out):,} characters)", file=sys.stderr)
