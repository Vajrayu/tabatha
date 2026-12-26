import json, sys, os
from PIL import Image, ImageDraw, ImageFont
d = sys.argv[1]; out = os.path.join(d, 'hud'); os.makedirs(out, exist_ok=True)
J = json.load(open(os.path.join(d, 'hud.json')))
F = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf', 34)
INK, AMB = (27, 42, 74), (255, 209, 102)
def state(t):
  k = []
  for ht, keys in J['hud']:
    if ht <= t: k = keys
  return k
lines = []
fr = J['frames']
for i, (name, t) in enumerate(fr):
  im = Image.open(os.path.join(d, name)).convert('RGB'); W, H = im.size
  keys = state(t)
  if keys:
    dr = ImageDraw.Draw(im)
    caps = [(k if len(k) > 1 else k.upper()) for k in keys]
    ws = [max(70, dr.textlength(c, font=F) + 40) for c in caps]
    plus = 40; total = sum(ws) + plus * (len(caps) - 1); x = (W - total) / 2; y = H - 120
    for j, (c, w) in enumerate(zip(caps, ws)):
      dr.rectangle([x + 6, y + 6, x + w + 6, y + 72 + 6], fill=INK)
      dr.rectangle([x, y, x + w, y + 72], fill=AMB, outline=INK, width=4)
      dr.text((x + w / 2, y + 36), c, font=F, fill=INK, anchor='mm')
      x += w
      if j < len(caps) - 1:
        dr.text((x + plus / 2, y + 36), '+', font=F, fill=(255, 255, 255), anchor='mm', stroke_width=4, stroke_fill=INK); x += plus
  p = os.path.join(out, name); im.save(p)
  dur = ((fr[i + 1][1] if i + 1 < len(fr) else t + 100) - t) / 1000
  lines += [f"file '{p}'", f'duration {dur:.3f}']
lines.append(f"file '{os.path.join(out, fr[-1][0])}'")
open(os.path.join(d, 'hud.txt'), 'w').write('\n'.join(lines))
