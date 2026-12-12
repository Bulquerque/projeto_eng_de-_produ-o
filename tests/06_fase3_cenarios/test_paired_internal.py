import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

if __name__ == '__main__':
    subprocess.run(['node', str(Path(__file__).with_name('paired-contracts.mjs')), '--internal'], cwd=ROOT, check=True)
