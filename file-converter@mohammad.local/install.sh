#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UUID="file-converter@mohammad.local"
DEST="$HOME/.local/share/gnome-shell/extensions/$UUID"

if ! command -v python3 >/dev/null 2>&1; then
    echo "Python 3 is required."
    exit 1
fi

if ! python3 -c 'import gi; gi.require_version("Gtk", "4.0"); from gi.repository import Gtk' >/dev/null 2>&1; then
    echo "GTK4 Python bindings are missing. On Ubuntu, install them with:"
    echo "  sudo apt install python3-gi gir1.2-gtk-4.0"
    exit 1
fi

mkdir -p "$DEST"
cp "$ROOT/metadata.json" "$ROOT/extension.js" "$ROOT/stylesheet.css" "$ROOT/file-magic.py" "$DEST/"
chmod +x "$DEST/file-magic.py"

if [ -d "$ROOT/schemas" ]; then
    cp -r "$ROOT/schemas" "$DEST/"
    glib-compile-schemas "$DEST/schemas"
fi

echo "File Magic installed to: $DEST"
echo "Enable it with:"
echo "  gnome-extensions enable $UUID"
echo
echo "Optional conversion engines (install only what you need):"
echo "  sudo apt install imagemagick ffmpeg libreoffice pandoc"
echo "Font conversion also needs: python3 -m pip install --user fonttools brotli"
echo
echo "If the extension does not appear, log out and back in, then enable it."
