#!/usr/bin/env python3
import os
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path

import gi

gi.require_version('Gtk', '4.0')
from gi.repository import Gdk, Gio, GLib, Gtk

APP_ID = 'local.mohammad.FileMagic'
IMAGE_FORMATS = ['png', 'jpg', 'webp', 'avif', 'gif', 'ico', 'bmp', 'tiff']
AUDIO_FORMATS = ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac', 'opus', 'aiff']
VIDEO_FORMATS = ['mp4', 'webm', 'mkv', 'mov', 'gif']

GROUPS = {
    'image': {'from': {'png', 'jpg', 'jpeg', 'webp', 'bmp', 'tif', 'tiff', 'gif', 'heic', 'avif', 'svg', 'ico'}, 'to': IMAGE_FORMATS},
    'video': {'from': {'mp4', 'mkv', 'mov', 'avi', 'webm', 'flv', 'm4v'}, 'to': VIDEO_FORMATS + AUDIO_FORMATS},
    'audio': {'from': set(AUDIO_FORMATS + ['wma']), 'to': AUDIO_FORMATS},
    'font': {'from': {'ttf', 'otf', 'woff2'}, 'to': ['ttf', 'otf', 'woff2']},
    'word': {'from': {'doc', 'docx', 'odt', 'rtf', 'txt'}, 'to': ['pdf', 'docx', 'odt', 'rtf', 'txt']},
    'sheet': {'from': {'xls', 'xlsx', 'ods', 'csv'}, 'to': ['pdf', 'xlsx', 'ods', 'csv']},
    'slides': {'from': {'ppt', 'pptx', 'odp'}, 'to': ['pdf', 'pptx', 'odp']},
    'markdown': {'from': {'md', 'markdown'}, 'to': ['html', 'docx', 'odt', 'pdf', 'txt']},
}


def group_for(path: Path):
    suffix = path.suffix.lower().lstrip('.')
    for name, data in GROUPS.items():
        if suffix in data['from']:
            return name
    return None


def compatible_formats(paths):
    groups = [group_for(path) for path in paths]
    if not groups or any(group is None for group in groups) or len(set(groups)) != 1:
        return []
    group = groups[0]
    formats = GROUPS[group]['to']
    if group == 'font':
        suffixes = {path.suffix.lower().lstrip('.') for path in paths}
        if suffixes <= {'ttf', 'otf'}:
            formats = ['woff2']
        else:
            formats = ['ttf', 'otf']
    return [fmt for fmt in formats if all(path.suffix.lower().lstrip('.') != fmt for path in paths)]


def command_exists(name):
    return shutil.which(name) is not None


def unique_destination(directory: Path, stem: str, extension: str):
    candidate = directory / f'{stem}.{extension}'
    index = 1
    while candidate.exists():
        candidate = directory / f'{stem} ({index}).{extension}'
        index += 1
    return candidate


def run_command(args):
    result = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if result.returncode != 0:
        message = (result.stderr or result.stdout or 'The converter returned an error').strip().splitlines()
        raise RuntimeError(message[-1] if message else 'Conversion failed')


def convert_one(source: Path, extension: str, destination_dir: Path):
    kind = group_for(source)
    if not kind:
        raise RuntimeError('This file type is not supported')

    with tempfile.TemporaryDirectory(prefix='file-magic-') as temp_name:
        temp = Path(temp_name)
        output = temp / f'{source.stem}.{extension}'

        if kind == 'image':
            binary = shutil.which('magick') or shutil.which('convert')
            if not binary:
                raise RuntimeError('Install ImageMagick to convert images')
            source_arg = f'{source}[0]' if source.suffix.lower() not in {'.gif', '.webp'} else str(source)
            args = [binary, source_arg]
            if extension in {'jpg', 'bmp'}:
                args += ['-background', 'white', '-alpha', 'remove']
            if extension == 'ico':
                args += ['-background', 'none', '-resize', '256x256', '-gravity', 'center', '-extent', '256x256', '-define', 'icon:auto-resize=64,48,32,16']
            args.append(str(output))
            run_command(args)

        elif kind in {'video', 'audio'}:
            if not command_exists('ffmpeg'):
                raise RuntimeError('Install FFmpeg to convert audio and video')
            args = ['ffmpeg', '-y', '-nostdin', '-i', str(source)]
            if extension in AUDIO_FORMATS:
                args += ['-vn']
            if extension == 'mp4':
                args += ['-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-movflags', '+faststart']
            args.append(str(output))
            run_command(args)

        elif kind == 'font':
            try:
                from fontTools.ttLib import TTFont
            except ImportError:
                raise RuntimeError('Install FontTools and Brotli: python3 -m pip install --user fonttools brotli')
            font = TTFont(str(source))
            font.flavor = 'woff2' if extension == 'woff2' else ('woff' if extension == 'woff' else None)
            font.save(str(output))

        elif kind in {'word', 'sheet', 'slides'}:
            if not command_exists('soffice'):
                raise RuntimeError('Install LibreOffice to convert office documents')
            profile = temp / 'profile'
            target_format = 'txt:Text' if extension == 'txt' else extension
            run_command(['soffice', f'-env:UserInstallation={profile.as_uri()}', '--headless', '--convert-to', target_format, '--outdir', str(temp), str(source)])
            generated = temp / f'{source.stem}.{extension}'
            if not generated.exists():
                alternatives = list(temp.glob(f'{source.stem}.*'))
                alternatives = [item for item in alternatives if item != source]
                if not alternatives:
                    raise RuntimeError('LibreOffice did not create an output file')
                generated = alternatives[0]
            output = generated

        elif kind == 'markdown':
            if not command_exists('pandoc'):
                raise RuntimeError('Install Pandoc to convert Markdown files')
            run_command(['pandoc', '-s', str(source), '-o', str(output)])

        if not output.exists():
            raise RuntimeError('The converter did not create an output file')
        destination = unique_destination(destination_dir, source.stem, extension)
        shutil.move(str(output), str(destination))
        return destination


class FileMagicWindow(Gtk.ApplicationWindow):
    def __init__(self, app):
        super().__init__(application=app, title='File Magic')
        self.set_default_size(620, 700)
        self.set_resizable(True)
        self.files = []
        self.output_dir = None
        self._build_ui()
        self._refresh_formats()

    def _build_ui(self):
        root = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=18)
        root.set_margin_top(24)
        root.set_margin_bottom(24)
        root.set_margin_start(24)
        root.set_margin_end(24)
        self.set_child(root)

        header = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=12)
        title_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=3)
        title = Gtk.Label(label='File Magic', xalign=0)
        title.add_css_class('title-1')
        subtitle = Gtk.Label(label='Convert files without leaving your desktop', xalign=0)
        subtitle.add_css_class('dim-label')
        title_box.append(title)
        title_box.append(subtitle)
        header.append(title_box)
        root.append(header)

        self.drop_area = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10)
        self.drop_area.add_css_class('drop-area')
        self.drop_area.set_halign(Gtk.Align.FILL)
        self.drop_area.set_hexpand(True)
        self.drop_area.set_size_request(-1, 150)
        drop_icon = Gtk.Image.new_from_icon_name('document-open-symbolic')
        drop_icon.set_pixel_size(38)
        drop_label = Gtk.Label(label='Drop files here')
        drop_label.add_css_class('title-2')
        drop_hint = Gtk.Label(label='or choose files from your computer')
        drop_hint.add_css_class('dim-label')
        self.drop_area.append(drop_icon)
        self.drop_area.append(drop_label)
        self.drop_area.append(drop_hint)
        self.drop_area.set_valign(Gtk.Align.CENTER)
        root.append(self.drop_area)

        drop_target = Gtk.DropTarget.new(Gdk.FileList, Gdk.DragAction.COPY)
        drop_target.connect('drop', self._on_drop)
        self.drop_area.add_controller(drop_target)

        choose_row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        choose_button = Gtk.Button(label='Add files')
        choose_button.set_icon_name('list-add-symbolic')
        choose_button.connect('clicked', self._choose_files)
        clear_button = Gtk.Button(label='Clear')
        clear_button.add_css_class('flat')
        clear_button.connect('clicked', self._clear_files)
        choose_row.append(choose_button)
        choose_row.append(clear_button)
        choose_row.set_halign(Gtk.Align.END)
        root.append(choose_row)

        files_title = Gtk.Label(label='Selected files', xalign=0)
        files_title.add_css_class('heading')
        root.append(files_title)
        self.file_list = Gtk.ListBox()
        self.file_list.add_css_class('boxed-list')
        self.file_list.set_selection_mode(Gtk.SelectionMode.NONE)
        scroller = Gtk.ScrolledWindow()
        scroller.set_min_content_height(110)
        scroller.set_max_content_height(180)
        scroller.set_child(self.file_list)
        root.append(scroller)

        format_title = Gtk.Label(label='Output format', xalign=0)
        format_title.add_css_class('heading')
        root.append(format_title)
        self.format_model = Gtk.StringList.new([])
        self.format_dropdown = Gtk.DropDown(model=self.format_model)
        self.format_dropdown.set_hexpand(False)
        self.format_dropdown.set_halign(Gtk.Align.START)
        self.format_dropdown.set_size_request(240, -1)
        root.append(self.format_dropdown)

        location_title = Gtk.Label(label='Save location', xalign=0)
        location_title.add_css_class('heading')
        root.append(location_title)
        location_row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=10)
        self.location_label = Gtk.Label(label='Next to each original file', xalign=0)
        self.location_label.set_hexpand(True)
        self.location_label.add_css_class('dim-label')
        self.folder_button = Gtk.Button(label='Choose folder')
        self.folder_button.set_icon_name('folder-open-symbolic')
        self.folder_button.connect('clicked', self._choose_folder)
        self.reset_folder_button = Gtk.Button.new_from_icon_name('edit-clear-symbolic')
        self.reset_folder_button.add_css_class('flat')
        self.reset_folder_button.set_tooltip_text('Save next to original files')
        self.reset_folder_button.connect('clicked', self._reset_folder)
        location_row.append(self.location_label)
        location_row.append(self.folder_button)
        location_row.append(self.reset_folder_button)
        root.append(location_row)

        self.status = Gtk.Label(label='Add files to get started', xalign=0)
        self.status.add_css_class('dim-label')
        root.append(self.status)

        self.convert_button = Gtk.Button(label='Convert files')
        self.convert_button.set_icon_name('emblem-ok-symbolic')
        self.convert_button.add_css_class('suggested-action')
        self.convert_button.add_css_class('pill')
        self.convert_button.set_size_request(-1, 46)
        self.convert_button.set_sensitive(False)
        self.convert_button.connect('clicked', self._convert)
        root.append(self.convert_button)

        css = b'''
        .drop-area { border: 2px dashed alpha(currentColor, 0.28); border-radius: 18px; padding: 22px; background: alpha(currentColor, 0.035); }
        .drop-area:hover { border-color: @accent_color; background: alpha(@accent_bg_color, 0.10); }
        .file-row { padding: 8px 12px; }
        '''
        provider = Gtk.CssProvider()
        provider.load_from_data(css)
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)

    def _on_drop(self, _target, value, _x, _y):
        try:
            dropped = value.get_files()
            self._add_paths([Path(item.get_path()) for item in dropped if item.get_path()])
            return True
        except Exception as error:
            self._set_status(str(error), True)
            return False

    def _choose_files(self, _button):
        dialog = Gtk.FileDialog(title='Choose files')
        dialog.open_multiple(self, None, self._files_chosen)

    def _files_chosen(self, dialog, result):
        try:
            model = dialog.open_multiple_finish(result)
            paths = [Path(model.get_item(i).get_path()) for i in range(model.get_n_items()) if model.get_item(i).get_path()]
            self._add_paths(paths)
        except GLib.Error:
            pass

    def _add_paths(self, paths):
        added = False
        existing = {str(path) for path in self.files}
        for path in paths:
            if path.is_file() and str(path) not in existing:
                self.files.append(path)
                existing.add(str(path))
                added = True
        if added:
            self._render_files()
            self._refresh_formats()

    def _render_files(self):
        while row := self.file_list.get_row_at_index(0):
            self.file_list.remove(row)
        for path in self.files:
            row_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=10)
            row_box.add_css_class('file-row')
            image = Gtk.Image.new_from_icon_name('text-x-generic-symbolic')
            image.set_pixel_size(24)
            info = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=2)
            name = Gtk.Label(label=path.name, xalign=0)
            name.set_ellipsize(3)
            detail = Gtk.Label(label=f'{path.parent}  ·  {self._human_size(path.stat().st_size)}', xalign=0)
            detail.add_css_class('dim-label')
            detail.add_css_class('caption')
            info.append(name)
            info.append(detail)
            info.set_hexpand(True)
            row_box.append(image)
            row_box.append(info)
            row = Gtk.ListBoxRow()
            row.set_child(row_box)
            self.file_list.append(row)
        self.status.set_text(f'{len(self.files)} file(s) selected' if self.files else 'Add files to get started')

    @staticmethod
    def _human_size(size):
        value = float(size)
        for unit in ['B', 'KB', 'MB', 'GB']:
            if value < 1024 or unit == 'GB':
                return f'{value:.1f} {unit}'
            value /= 1024

    def _refresh_formats(self):
        formats = compatible_formats(self.files)
        self.format_model.splice(0, self.format_model.get_n_items(), formats)
        self.convert_button.set_sensitive(bool(self.files and formats))
        if self.files and not formats:
            self._set_status('These files need to be the same supported type to convert together', True)
        elif formats:
            self.format_dropdown.set_selected(0)

    def _clear_files(self, _button):
        self.files.clear()
        self._render_files()
        self._refresh_formats()

    def _choose_folder(self, _button):
        dialog = Gtk.FileDialog(title='Choose destination folder')
        dialog.select_folder(self, None, self._folder_chosen)

    def _folder_chosen(self, dialog, result):
        try:
            folder = dialog.select_folder_finish(result)
            self.output_dir = Path(folder.get_path())
            self.location_label.set_text(str(self.output_dir))
        except GLib.Error:
            pass

    def _reset_folder(self, _button):
        self.output_dir = None
        self.location_label.set_text('Next to each original file')

    def _set_status(self, message, error=False):
        self.status.set_text(message)
        self.status.remove_css_class('error')
        if error:
            self.status.add_css_class('error')

    def _convert(self, _button):
        selected = self.format_dropdown.get_selected_item()
        if not selected or not self.files:
            return
        extension = selected.get_string()
        files = list(self.files)
        output_dir = self.output_dir
        self.convert_button.set_sensitive(False)
        self._set_status(f'Converting {len(files)} file(s)…')

        def worker():
            successes, failures = [], []
            for path in files:
                try:
                    target = output_dir or path.parent
                    result = convert_one(path, extension, target)
                    successes.append(result)
                except Exception as error:
                    failures.append(f'{path.name}: {error}')
            GLib.idle_add(self._conversion_finished, successes, failures)

        threading.Thread(target=worker, daemon=True).start()

    def _conversion_finished(self, successes, failures):
        self.convert_button.set_sensitive(bool(compatible_formats(self.files)))
        if failures:
            message = f'{len(successes)} converted · {len(failures)} failed: {failures[0]}'
            self._set_status(message, True)
        else:
            self._set_status(f'Finished — {len(successes)} file(s) saved successfully')
        return GLib.SOURCE_REMOVE


class FileMagicApplication(Gtk.Application):
    def __init__(self):
        super().__init__(application_id=APP_ID)

    def do_activate(self):
        window = self.props.active_window
        if not window:
            window = FileMagicWindow(self)
        window.present()


if __name__ == '__main__':
    app = FileMagicApplication()
    raise SystemExit(app.run(None))
