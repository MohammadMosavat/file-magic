# File Magic

A GNOME Shell extension that converts files from the top bar — no extra app window.
Everything lives in one popup panel with **Convert**, **Settings** and **About** tabs.

## Features

- **Convert tab**: copy files (Ctrl+C or copy their paths), open the Magic button, and pick a format.
  - Single file: click a format chip and it converts immediately.
  - Multiple files: pick one format for all files, or click any file to change its format separately.
- **Settings tab**:
  - Five accent themes (purple, blue, green, orange, pink).
  - Top bar button style: icon only, text only, or both.
  - Open on hover and replace-original toggles.
  - Default output format per file category (images, videos, audio, fonts, PDF, documents, Markdown, sheets, slides).
- **About tab**: links to the repo and an **Update extension from GitHub** button.

Supported conversions cover common and legacy formats:

- Images: PNG, JPG, WebP, AVIF, GIF, ICO, BMP, TIFF, TGA, PCX, PPM, PGM, PBM, XBM, XPM, PSD, JP2, HEIC, SVG, PDF
- Video: MP4, WebM, MKV, MOV, AVI, FLV, M4V, GIF, MPG, WMV, 3GP, OGV, TS (plus audio extraction)
- Audio: MP3, WAV, FLAC, OGG, M4A, AAC, OPUS, AIFF, WMA, AC3, AU
- Documents: PDF, DOCX, DOC, ODT, RTF, TXT, MD, HTML, EPUB, XLS/XLSX/ODS/CSV, PPT/PPTX/ODP
- Fonts: TTF, OTF, WOFF2

## Install from GitHub Releases (no cloning)

Download the latest extension zip:

```bash
curl -L -o /tmp/file-magic.zip \
  https://github.com/MohammadMosavat/file-magic/releases/latest/download/file-magic@MohammadMosavat.github.io.shell-extension.zip
gnome-extensions install --force /tmp/file-magic.zip
```

Log out and back in, then enable it:

```bash
gnome-extensions enable file-magic@MohammadMosavat.github.io
```

Or download the zip manually from the
[Releases page](https://github.com/MohammadMosavat/file-magic/releases/latest).

## Install from source

```bash
git clone https://github.com/MohammadMosavat/file-magic.git
cd file-magic
gnome-extensions pack --force \
  --extra-source=convert.js \
  --extra-source=pages.js \
  --extra-source=previews.js \
  --extra-source=widgets.js \
  --extra-source=icons \
  --extra-source=LICENSE
gnome-extensions install --force file-magic@MohammadMosavat.github.io.shell-extension.zip
```

Log out and back in, then:

```bash
gnome-extensions enable file-magic@MohammadMosavat.github.io
```

## Requirements

Install the tools for the conversions you use:

```bash
sudo apt install librsvg2-bin imagemagick ffmpeg libreoffice pandoc \
  fonttools python3-brotli libheif1 poppler-utils
```

## Usage

1. Select files in your file manager and press **Ctrl+C** (or copy their full paths).
2. Click or hover over **Magic** in the top bar.
3. Pick an output format. For several files, you can change the format for each file individually.
4. Turn on **Replace original** if you want the old file moved to the Trash.
5. Click **Convert**. Files are saved next to the originals.

## Update

Open the extension → **About** tab → **Update extension from GitHub**, then log out and back in.

## License

GPL-3.0-or-later
