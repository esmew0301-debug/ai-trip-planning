"""Turn docs/validation-screens/photos-3d/rec/*.jpg (+ frames.json timing) into transition-2d-3d.gif."""
import json, os, sys
from PIL import Image

out = os.path.join(os.path.dirname(__file__), "../docs/validation-screens/photos-3d")
rec = os.path.join(out, "rec")
shots = json.load(open(os.path.join(rec, "frames.json")))[::2]  # every other frame: ~130 ms apart, small file
frames, durations = [], []
for i, s in enumerate(shots):
    im = Image.open(os.path.join(rec, s["file"])).convert("RGB").resize((680, 392), Image.LANCZOS)
    frames.append(im.quantize(colors=80, method=Image.Quantize.MEDIANCUT))
    nxt = shots[i + 1]["t"] if i + 1 < len(shots) else s["t"] + 600
    durations.append(max(40, nxt - s["t"]))
frames[0].save(os.path.join(out, "transition-2d-3d.gif"), save_all=True, append_images=frames[1:], duration=durations, loop=0, optimize=True)
print(len(frames), "frames,", sum(durations), "ms")
