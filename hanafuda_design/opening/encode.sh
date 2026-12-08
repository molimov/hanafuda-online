#!/bin/sh
# PNG 連番（f0001.png …）を、サイト用の mp4（H.264）と webm（VP9）にする。
# 使い方: sh encode.sh <連番のフォルダ> <出力名（拡張子なし）>
set -e
IN="$1"; OUT="$2"
ffmpeg -y -loglevel error -framerate 30 -i "$IN/f%04d.png" -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2" -c:v libx264 -preset slow -crf 23 -pix_fmt yuv420p -movflags +faststart -an "$OUT.mp4"
ffmpeg -y -loglevel error -framerate 30 -i "$IN/f%04d.png" -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2" -c:v libvpx-vp9 -b:v 0 -crf 36 -row-mt 1 -pix_fmt yuv420p -an "$OUT.webm"
ls -la "$OUT.mp4" "$OUT.webm"
