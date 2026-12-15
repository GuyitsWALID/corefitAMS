"""Offline checks for the environment target guard (P76)."""
import json
from pathlib import Path
import sys
import unittest

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "supabase" / "scripts"))
from target import GuardError, plan  # noqa: E402

ENVIRONMENTS = json.loads((ROOT / "supabase" / "environments.json").read_text())
PRODUCTION = ENVIRONMENTS["production"]["project_ref"]


class TargetGuard(unittest.TestCase):
    def test_committed_environments_are_distinct(self):
        refs = [e["project_ref"] for e in ENVIRONMENTS.values() if e.get("project_ref")]
        self.assertEqual(len(refs), len(set(refs)))
        self.assertEqual(ENVIRONMENTS["development"]["target"], "local")
        self.assertEqual([k for k, e in ENVIRONMENTS.items() if e["seed"]], ["development"])

    def test_development_is_local_and_seeded(self):
        self.assertEqual(plan("development", ENVIRONMENTS, PRODUCTION, True, apply=True, include_seed=True),
                         [["supabase", "db", "reset", "--local"]])

    def test_production_defaults_to_dry_run(self):
        self.assertEqual(plan("production", ENVIRONMENTS, PRODUCTION, True),
                         [["supabase", "db", "push", "--linked", "--dry-run"]])

    def test_production_apply_dry_runs_first(self):
        commands = plan("production", ENVIRONMENTS, PRODUCTION, True, apply=True)
        self.assertIn("--dry-run", commands[0])
        self.assertNotIn("--include-seed", sum(commands, []))

    def test_refusals(self):
        cases = [
            ("production", "nwfgrjpyzhoahezqeloz", True, False),  # wrong linked project
            ("production", None, True, False),                    # not linked
            ("production", PRODUCTION, True, True),               # seed blocked in production
            ("production", PRODUCTION, False, False),             # uncommitted migrations
            ("staging", PRODUCTION, True, False),                 # deferred staging
            ("preview", PRODUCTION, True, False),                 # unknown environment
        ]
        for name, linked, clean, seed in cases:
            with self.subTest(name=name, linked=linked, clean=clean, seed=seed):
                with self.assertRaises(GuardError):
                    plan(name, ENVIRONMENTS, linked, clean, apply=True, include_seed=seed)

    def test_shared_project_refused(self):
        shared = json.loads(json.dumps(ENVIRONMENTS))
        shared["staging"]["project_ref"] = PRODUCTION
        with self.assertRaises(GuardError):
            plan("staging", shared, PRODUCTION, True)


if __name__ == "__main__":
    unittest.main()
