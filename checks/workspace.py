"""Check the local database response against the app's TypeScript contract."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"


def main():
    compiler = WEB / "node_modules/typescript/bin/tsc"
    if not compiler.exists():
        raise SystemExit("Run npm ci in web first.")
    result = subprocess.run(
        [sys.executable, "supabase/tests/run.py"], cwd=ROOT,
        stdout=subprocess.PIPE, text=True, check=True,
    )
    payloads = [line.strip().removeprefix("AMS_CONTRACT=")
                for line in result.stdout.splitlines()
                if line.strip().startswith("AMS_CONTRACT=")]
    if len(payloads) != 1:
        raise SystemExit("Expected one synthetic workspace response from PostgreSQL.")
    payload = json.loads(payloads[0])
    if not payload.get("assignments"):
        raise SystemExit("Expected scoped assignments in the database response.")
    with tempfile.TemporaryDirectory(dir=WEB) as tmp:
        example = Path(tmp) / "workspace-check.ts"
        example.write_text(
            'import type { WorkspaceContext } from "../src/workspace";\n'
            f'const response: WorkspaceContext = {json.dumps(payload)};\n',
            encoding="utf8",
        )
        subprocess.run(
            ["node", compiler, "--strict", "--noEmit", "--skipLibCheck",
             "--target", "ES2022", "--module", "esnext", "--moduleResolution",
             "bundler", example], cwd=ROOT, check=True,
        )
    print("PostgreSQL isolation checks passed and workspace response matches web types.")


if __name__ == "__main__":
    main()
