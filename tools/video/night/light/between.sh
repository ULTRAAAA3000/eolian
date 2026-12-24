#!/bin/sh
# Half of the lens is enough to render (optic.py run ... 0-299:2): this makes the odd frames from the
# motion between their neighbours, across the end of the loop too.   between.sh LOOP_DIR
set -e
T=$(mktemp -d)
for i in $(seq 0 152); do
  cp "$1/$(printf %04d $(((i * 2 + 298) % 300))).jpg" "$T/s$(printf %03d "$i").jpg"
done
ffmpeg -v error -framerate 30 -i "$T/s%03d.jpg" \
  -vf "minterpolate=fps=60:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1:scd=none" -qmin 1 -q:v 1 "$T/o%04d.jpg"
# the first picture is frame 298, and ffmpeg counts from 1
for i in $(seq 1 2 299); do cp "$T/o$(printf %04d $((i + 3))).jpg" "$1/$(printf %04d "$i").jpg"; done
rm -r "$T"
