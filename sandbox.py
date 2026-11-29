"""Run untrusted user code on the CI runner with no secrets and no network.

The user code runs as an unprivileged user (nobody), in a fresh network namespace,
with an empty environment and a private working folder. Secrets in the runner
environment are never visible to it."""
import os
import shutil
import subprocess
import tempfile

RUN_TIMEOUT = 40
TOOLPATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/go/bin:/usr/lib/jvm/default/bin"

# lang -> (source file, shell command run inside the work folder)
LANGS = {
    "python": ("main.py", "python3 main.py"),
    "javascript": ("main.js", "node main.js"),
    "bash": ("main.sh", "bash main.sh"),
    "c": ("main.c", "gcc -O1 -o main main.c -lm && ./main"),
    "cpp": ("main.cpp", "g++ -std=c++17 -O1 -o main main.cpp && ./main"),
    "java": ("Main.java", "javac -encoding UTF-8 Main.java && java -Xmx512m Main"),
    "go": ("main.go", "go run main.go"),
    "ruby": ("main.rb", "ruby main.rb"),
    "php": ("main.php", "php main.php"),
    "rust": ("main.rs", "rustc -O -o main main.rs && ./main"),
}
LABEL = {"python": "Python", "javascript": "JavaScript", "bash": "Bash", "c": "C", "cpp": "C++", "java": "Java", "go": "Go", "ruby": "Ruby", "php": "PHP", "rust": "Rust"}
SKIP_EXT = {".py", ".js", ".sh", ".c", ".cpp", ".java", ".go", ".rb", ".php", ".rs", ".class", ".pyc"}
KEEP_EXT = {".png", ".jpg", ".jpeg", ".svg", ".csv", ".txt", ".json", ".xlsx", ".pdf", ".html", ".md"}


def run(lang: str, code: str):
    """Returns (rc, stdout, stderr, work_dir, new_files)."""
    src, cmd = LANGS[lang]
    d = tempfile.mkdtemp(prefix="sbx")
    os.chmod(d, 0o777)
    with open(os.path.join(d, src), "w", encoding="utf-8") as fh:
        fh.write(code)
    os.chmod(os.path.join(d, src), 0o644)
    env = [
        "PATH=" + TOOLPATH + ":/home/runner/.cargo/bin", "HOME=" + d, "TMPDIR=" + d, "LANG=C.UTF-8", "LC_ALL=C.UTF-8",
        "MPLBACKEND=Agg", "MPLCONFIGDIR=" + d, "GOCACHE=" + d + "/.gocache", "GOPATH=" + d + "/gopath", "GOFLAGS=-buildvcs=false",
        "GO111MODULE=off", "PYTHONIOENCODING=utf-8", "PYTHONDONTWRITEBYTECODE=1",
    ]
    full = ["sudo", "-n", "unshare", "-n", "setpriv", "--reuid=65534", "--regid=65534", "--clear-groups",
            "env", "-i"] + env + ["timeout", "-s", "KILL", str(RUN_TIMEOUT), "bash", "-c", cmd]
    try:
        p = subprocess.run(full, capture_output=True, text=True, timeout=RUN_TIMEOUT + 20, cwd=d, errors="replace")
        out, err, rc = p.stdout, p.stderr, p.returncode
        if rc == 137:
            err = (err + "\nالكود خد وقت أكتر من %d ثانية واتوقف." % RUN_TIMEOUT).strip()
    except subprocess.TimeoutExpired:
        out, err, rc = "", "الكود خد وقت أكتر من الحد واتوقف.", -1
    files = []
    for f in sorted(os.listdir(d)):
        fp = os.path.join(d, f)
        ext = os.path.splitext(f)[1].lower()
        if os.path.isfile(fp) and ext in KEEP_EXT and ext not in SKIP_EXT and f != src and os.path.getsize(fp) < 10_000_000:
            files.append(fp)
    return rc, out, err, d, files[:5]


def cleanup(d: str):
    shutil.rmtree(d, ignore_errors=True)
