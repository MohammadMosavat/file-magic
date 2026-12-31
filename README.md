# File Magic — GNOME Shell extension + GTK4 companion

File Magic adds a small icon to the GNOME top panel. Open it to launch a GTK4 window that accepts files by drag and drop or through the **Add files** button.

## Install from GitHub Releases (no cloning)

Install the requirements first:

```bash
sudo apt update
sudo apt install python3-gi gir1.2-gtk-4.0 unzip
```

Download the latest release, extract it, and run the installer:

```bash
curl -L -o /tmp/file-magic.zip \
  https://github.com/MohammadMosavat/file-magic/releases/latest/download/file-magic-gnome.zip
rm -rf /tmp/file-magic-install
unzip -q /tmp/file-magic.zip -d /tmp/file-magic-install
/tmp/file-magic-install/file-magic-gnome/file-converter@mohammad.local/install.sh
```

Then log out and back in, and enable the extension:

```bash
gnome-extensions enable file-converter@mohammad.local
```

You can also download the zip manually from the
[Releases page](https://github.com/MohammadMosavat/file-magic/releases/latest).

## Install from source

On Ubuntu, make sure GTK4's Python bindings are installed:

```bash
sudo apt update
sudo apt install python3-gi gir1.2-gtk-4.0
```

Then run the installer from the repo directory:

```bash
./file-converter@mohammad.local/install.sh
```

Enable the extension:

```bash
gnome-extensions enable file-converter@mohammad.local
```

If the extension is not loaded immediately, log out and back in. On Wayland, restarting GNOME Shell is not supported in the same way as on Xorg.

## Optional conversion engines

Install only the tools for the formats you intend to use:

```bash
sudo apt install imagemagick ffmpeg libreoffice pandoc
```

Font conversions use FontTools and Brotli:

```bash
python3 -m pip install --user fonttools brotli
```

On distributions that block user-wide pip installs, use a virtual environment or the distribution's `python3-fonttools` package where available.

## Current features

- GNOME top-panel launcher.
- GTK4 drag-and-drop for multiple local files.
- Add files using a native file picker.
- Format options based on the selected input type.
- Save beside each original file by default, or select a destination folder.
- Avoids overwriting existing files by adding `(1)`, `(2)`, etc.
- Per-file conversion errors are reported in the window.
- Uses ImageMagick, FFmpeg, LibreOffice, Pandoc and FontTools when installed.

## Notes

- For batch conversion, selected files must belong to the same supported conversion category and have at least one common output format.
- This is a first implementation. Some formats require additional codecs or libraries in the installed conversion tools.
- SVG input depends on ImageMagick's SVG delegate (often librsvg). HEIC input depends on HEIC support in ImageMagick.
- Office conversions use LibreOffice; output quality and supported conversions depend on the source document and LibreOffice filters.
