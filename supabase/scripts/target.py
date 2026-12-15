"""Run migrations only against the intended environment (P76).

    python supabase/scripts/target.py development [--apply]
    python supabase/scripts/target.py staging [--apply]

Without --apply the remote targets get a dry run. Seeds are restricted to the
local development stack and production stays blocked until its project is
approved and recorded in supabase/environments.json.
"""
import argparse
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
SUPABASE = ROOT / "supabase"


class GuardError(Exception):
    pass


def plan(name, environments, linked_ref, migrations_clean, apply=False, include_seed=False):
    """Return the CLI commands for a target or raise GuardError."""
    env = environments.get(name)
    if env is None:
        raise GuardError(f"unknown environment {name!r}")
    if include_seed and not env["seed"]:
        raise GuardError(f"seeds are blocked in {name}")
    if not migrations_clean:
        raise GuardError("supabase/migrations has uncommitted changes")
    if env["target"] == "local":
        return [["supabase", "db", "reset", "--local"]] if apply else [["supabase", "migration", "list", "--local"]]
    ref = env.get("project_ref")
    if not ref:
        raise GuardError(f"{name} has no approved project; record it in supabase/environments.json")
    others = {e.get("project_ref") for k, e in environments.items() if k != name} - {None}
    if ref in others:
        raise GuardError(f"{name} shares a project with another environment")
    if linked_ref != ref:
        raise GuardError(f"linked project is {linked_ref or 'none'}; run supabase link --project-ref {ref}")
    push = ["supabase", "db", "push", "--linked"]
    if not apply:
        return [push + ["--dry-run"]]
    return [push + ["--dry-run"], push + ["--yes"], ["supabase", "migration", "list", "--linked"]]


def linked_project():
    path = SUPABASE / ".temp" / "project-ref"
    return path.read_text().strip() if path.exists() else None


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("environment")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--include-seed", action="store_true")
    args = parser.parse_args(argv)
    environments = json.loads((SUPABASE / "environments.json").read_text())
    status = subprocess.run(["git", "status", "--porcelain", "--", "supabase/migrations"],
                            cwd=ROOT, capture_output=True, text=True, check=True).stdout
    try:
        commands = plan(args.environment, environments, linked_project(), not status.strip(),
                        args.apply, args.include_seed)
    except GuardError as error:
        print(f"refused: {error}", file=sys.stderr)
        return 2
    for command in commands:
        # Recheck the link before every remote step in case it changed mid-run.
        ref = environments[args.environment].get("project_ref")
        if ref and linked_project() != ref:
            print("refused: linked project changed", file=sys.stderr)
            return 2
        print("+", " ".join(command), flush=True)
        if subprocess.run(command, cwd=ROOT).returncode:
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
