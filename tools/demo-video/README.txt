The looping videos on the welcome page (extension/media/demo-q.webm, demo-b.webm, demo-s.webm), recorded from the real extension.
Run from this folder (needs Playwright, ffmpeg, Pillow; port 80 free; the cloud container has all of them):
  cp -r ../../extension /tmp/ext && echo '.ptbar{display:none!important}' >> /tmp/ext/switcher.css   # hides the "search inside pages" line
  for w in q b s; do EXT=/tmp/ext node rec.mjs /tmp/demo $w && python3 hud.py /tmp/demo/$w &&
    ffmpeg -y -f concat -safe 0 -i /tmp/demo/$w/hud.txt -vf "fps=20,scale=960:600:flags=lanczos,format=yuv420p" -c:v libvpx-vp9 -b:v 0 -crf 44 -an ../../extension/media/demo-$w.webm; done
Viewport 1200x750, so the groups panel stays closed. hud.py draws the keys being pressed. The sites are made-up pages on *.example.
