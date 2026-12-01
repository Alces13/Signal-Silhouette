"""Assemble the single-file app: src/* -> dist/index.html (+ dist/cat.mp4).
Run:  python3 build.py"""
import json, os, shutil
here = os.path.dirname(os.path.abspath(__file__))
rd = lambda p: open(os.path.join(here, p), encoding='utf-8').read()
page, app, sample = rd('src/page.html'), rd('src/app.js'), rd('src/sample.js')
core = rd('src/core.js').replace("if (typeof module !== 'undefined') module.exports = SS;", "")
sensor, glitch = rd('src/sensor.js'), rd('src/glitch.js')
mux = "/*! mp4-muxer 5.2.2 | MIT License | Copyright (c) 2023 Vanilagy | https://github.com/Vanilagy/mp4-muxer */\n" + rd('vendor/mp4-muxer.js')
worker_lib = json.dumps(sensor + '\n' + glitch).replace('</', '<\\/')   # SB + GL again, for the cat-wallpaper worker
for k, v in [('/*MUXER*/', mux), ('/*CORE*/', core), ('/*SENSOR*/', sensor), ('/*GLITCH*/', glitch), ('/*PROC*/', rd('src/proc.js')),
             ('/*APP*/', app.replace('/*SAMPLE*/', sample).replace("/*WORKERLIB*/''", worker_lib))]:
    assert k in page, k
    page = page.replace(k, v)
os.makedirs(os.path.join(here, 'dist'), exist_ok=True)
open(os.path.join(here, 'dist/index.html'), 'w', encoding='utf-8').write(page)
shutil.copy(os.path.join(here, 'assets/cat.mp4'), os.path.join(here, 'dist/cat.mp4'))
print('dist/index.html', len(page.encode()), 'bytes')
