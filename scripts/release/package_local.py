"""Package a Windows-built release with modes from its Git source archive."""
from pathlib import Path, PurePosixPath
import sys
import tarfile


def package(stage: Path, source: Path, output: Path):
    # The Windows filesystem does not retain Git's executable bit. Only
    # tracked executables and the two generated Linux binaries need it.
    with tarfile.open(source, "r:") as original:
        executables = {PurePosixPath(m.name) for m in original if m.isfile() and m.mode & 0o111}
    executables.update(map(PurePosixPath, ("backend/bin/server-linux", "backend/bin/migrate-linux")))

    def normalize(member):
        if not (member.isfile() or member.isdir()):
            raise ValueError("Only regular files and directories are allowed in releases")
        member.mode = 0o755 if member.isdir() or PurePosixPath(member.name) in executables else 0o644
        member.uid = member.gid = 0
        member.uname = member.gname = ""
        return member

    with tarfile.open(output, "w:gz", compresslevel=5) as archive:
        archive.add(stage, arcname=".", filter=normalize)


if __name__ == "__main__":
    package(*(Path(arg) for arg in sys.argv[1:]))
