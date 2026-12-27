# File Magic

A GNOME Shell extension that converts files from the top bar.

## Usage

1. Copy files (Ctrl+C) or copy their full paths.
2. Hover over the Magic button.
3. Pick a format. Turn on "Replace original" to move the old file to the Trash.

## Requirements

    sudo apt install librsvg2-bin imagemagick ffmpeg libreoffice pandoc fonttools python3-brotli libheif1

## Install from source

    gnome-extensions pack --force --extra-source=convert.js --extra-source=pages.js --extra-source=previews.js --extra-source=widgets.js --extra-source=icons --extra-source=LICENSE
    gnome-extensions install --force file-magic@MohammadMosavat.github.io.shell-extension.zip

Log out and back in, then:

    gnome-extensions enable file-magic@MohammadMosavat.github.io

## License

GPL-3.0-or-later
