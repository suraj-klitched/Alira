#!/usr/bin/env python3
"""Persistent stdin/stdout NSFW classifier worker reusing Alira's golden nsfw.tflite."""
import json
import os
import subprocess
import sys
import numpy as np

MODEL_PATH = os.environ.get("NSFW_MODEL_PATH", "/app/models/nsfw.tflite")
INPUT_SIZE = 224
THRESHOLD = 0.60
FRAME_BYTES = INPUT_SIZE * INPUT_SIZE * 3

_interp = None
_in_idx = None
_out_idx = None

def load_model():
    global _interp, _in_idx, _out_idx
    if _interp is not None:
        return True
    if not os.path.exists(MODEL_PATH):
        return False
    try:
        from ai_edge_litert.interpreter import Interpreter
    except Exception:
        from tflite_runtime.interpreter import Interpreter
    interp = Interpreter(model_path=MODEL_PATH, num_threads=2)
    interp.allocate_tensors()
    _interp = interp
    _in_idx = interp.get_input_details()[0]["index"]
    _out_idx = interp.get_output_details()[0]["index"]
    return True

def score_rgb_frame(raw):
    if not raw or len(raw) != FRAME_BYTES:
        return 0.0
    arr = np.frombuffer(raw, dtype=np.uint8).astype(np.float32) / 255.0
    arr = arr.reshape((1, INPUT_SIZE, INPUT_SIZE, 3))
    _interp.set_tensor(_in_idx, arr)
    _interp.invoke()
    out = _interp.get_tensor(_out_idx)[0]
    # Labels: [0]=drawings, [1]=hentai, [2]=neutral, [3]=porn, [4]=sexy
    return float(out[1] + out[3] + out[4])

def extract_frame(path, seek_sec=None):
    cmd = ["ffmpeg", "-v", "error"]
    if seek_sec is not None and seek_sec > 0:
        cmd += ["-ss", f"{seek_sec:.2f}"]
    cmd += [
        "-i", path,
        "-frames:v", "1",
        "-vf", f"scale={INPUT_SIZE}:{INPUT_SIZE}",
        "-f", "rawvideo",
        "-pix_fmt", "rgb24",
        "pipe:1",
    ]
    p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=15)
    if p.returncode != 0:
        return b""
    return p.stdout

def probe_duration(path):
    cmd = [
        "ffprobe", "-v", "error",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        path,
    ]
    try:
        p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=8)
        val = p.stdout.decode("utf-8", "ignore").strip()
        return float(val) if val else 0.0
    except Exception:
        return 0.0

def classify(path, kind):
    if not load_model():
        return {"ok": False, "error": "model_missing", "sensitive": False, "score": 0.0}
    if not path or not os.path.exists(path):
        return {"ok": True, "sensitive": False, "score": 0.0}
    max_score = 0.0
    if kind == "video":
        dur = probe_duration(path)
        points = [dur * 0.15, dur * 0.50, dur * 0.85] if dur > 0.5 else [0.0]
        for t in points:
            raw = extract_frame(path, t if t > 0 else None)
            if raw:
                sc = score_rgb_frame(raw)
                if sc > max_score:
                    max_score = sc
                if max_score >= THRESHOLD:
                    break
    else:
        raw = extract_frame(path, None)
        if raw:
            max_score = score_rgb_frame(raw)
    return {"ok": True, "sensitive": bool(max_score >= THRESHOLD), "score": round(max_score, 4)}

def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            res = classify(req.get("path", ""), req.get("kind", "image"))
            res["id"] = req_id
        except Exception as e:
            res = {"id": req_id, "ok": False, "error": str(e)[:120], "sensitive": False, "score": 0.0}
        sys.stdout.write(json.dumps(res) + "\n")
        sys.stdout.flush()

if __name__ == "__main__":
    main()
