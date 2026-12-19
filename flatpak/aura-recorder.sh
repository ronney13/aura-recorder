#!/bin/sh
# Flatpak launcher for Aura Recorder.
# zypak-wrapper comes from org.electronjs.Electron2.BaseApp.
export TMPDIR="${XDG_CACHE_HOME:-$HOME/.cache}/aura-recorder/tmp"
mkdir -p "$TMPDIR"
exec zypak-wrapper /app/aura-recorder/aura-recorder "$@"
