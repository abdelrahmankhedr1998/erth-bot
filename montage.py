"""Build a photo montage video with ffmpeg. Used by docgen_entry.py (kind=montage)."""
import os
import shutil
import subprocess
import tempfile

W = 1080
FPS = 30
PER = 3.5
XF = 0.6


def _run(args):
    p = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if p.returncode != 0:
        raise RuntimeError(p.stderr.decode("utf-8", "ignore")[-900:])
    return p


def build_montage(paths, out_path, per=PER, xf=XF):
    paths = [p for p in paths if p and os.path.exists(p)][:12]
    if not paths:
        raise ValueError("no images")
    tmp = tempfile.mkdtemp()
    try:
        clips = []
        for i, path in enumerate(paths):
            clip = os.path.join(tmp, f"c{i}.mp4")
            vf = (
                f"scale={W}:{W}:force_original_aspect_ratio=increase,crop={W}:{W},"
                f"zoompan=z='min(zoom+0.0012,1.14)':d=1:"
                f"x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s={W}x{W}:fps={FPS},"
                f"format=yuv420p"
            )
            _run([
                "ffmpeg", "-y", "-loop", "1", "-framerate", str(FPS), "-i", path,
                "-t", str(per), "-vf", vf, "-r", str(FPS),
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", clip,
            ])
            clips.append(clip)

        if len(clips) == 1:
            shutil.copy(clips[0], out_path)
            return out_path

        inputs = []
        for c in clips:
            inputs += ["-i", c]
        chain = []
        prev = "[0:v]"
        offset = per - xf
        for i in range(1, len(clips)):
            outl = f"[v{i}]"
            chain.append(f"{prev}[{i}:v]xfade=transition=fade:duration={xf}:offset={offset:.3f}{outl}")
            prev = outl
            offset += per - xf
        _run([
            "ffmpeg", "-y", *inputs, "-filter_complex", ";".join(chain),
            "-map", prev, "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
            "-pix_fmt", "yuv420p", "-movflags", "+faststart", out_path,
        ])
        return out_path
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
