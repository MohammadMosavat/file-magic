// SPDX-License-Identifier: GPL-3.0-or-later
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {convert, formatsFor, iconFor, kindOf} from './convert.js';
import {aboutPage, settingsPage, THEMES} from './pages.js';
import {textPreview, thumbnail} from './previews.js';
import {button, chipGrid, column, label} from './widgets.js';

const HOVER_DELAY_MS = 250;
const IDLE_TEXT = 'Feed me files! Select them, press Ctrl+C, then come back 🍽️';
const TAB_LABELS = {
    Convert: 'Convert ✨',
    Settings: 'Settings ⚙️',
    About: 'About 💜',
};

export default class FileMagicExtension extends Extension {
    _icon(name) {
        return Gio.icon_new_for_string(`${this.path}/icons/${name}-symbolic.svg`);
    }

    enable() {
        this._files = [];
        this._choices = new Map();   // file URI -> chosen format
        this._lastUsed = new Map();  // file type -> last chosen format
        this._expanded = null;
        this._busy = false;
        this._hoverId = 0;
        this._cancellable = new Gio.Cancellable();
        this._settings = this.getSettings();

        this._indicator = new PanelMenu.Button(0.5, 'File Magic');
        const box = new St.BoxLayout({style_class: 'panel-status-menu-box'});
        this._panelIcon = new St.Icon({style_class: 'system-status-icon'});
        this._panelLabel = new St.Label({y_align: Clutter.ActorAlign.CENTER});
        box.add_child(this._panelIcon);
        box.add_child(this._panelLabel);
        this._indicator.add_child(box);
        this._buildMenu();
        this._setPanel('wand', 'Magic');
        this._applySettings();
        this._settingsId = this._settings.connect('changed', () => this._applySettings());

        this._indicator.connect('enter-event', () => {
            this._stopHover();
            if (!this._settings.get_boolean('open-on-hover'))
                return Clutter.EVENT_PROPAGATE;
            this._hoverId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HOVER_DELAY_MS, () => {
                this._hoverId = 0;
                this._indicator.menu.open();
                return GLib.SOURCE_REMOVE;
            });
            return Clutter.EVENT_PROPAGATE;
        });
        this._indicator.connect('leave-event', () => {
            this._stopHover();
            return Clutter.EVENT_PROPAGATE;
        });
        this._indicator.menu.connect('open-state-changed', (_menu, open) => {
            this._stopHover();
            if (this._busy)
                return;
            if (open)
                this._readClipboard();
            else
                this._setPanel('wand', 'Magic');
        });

        Main.panel.addToStatusArea(this.uuid, this._indicator, 0, 'right');
    }

    disable() {
        this._stopHover();
        this._cancellable.cancel();
        this._cancellable = null;
        this._settings.disconnect(this._settingsId);
        this._settings = null;
        this._indicator.destroy();
        this._indicator = null;
        this._files = [];
        this._choices = null;
        this._lastUsed = null;
    }

    _bigIcon(name) {
        return new St.Icon({gicon: this._icon(name), icon_size: 48});
    }

    _setPanel(icon, text) {
        this._panelIcon.gicon = this._icon(icon);
        this._panelLabel.text = text;
        this._applyPanelStyle();
    }

    _applyPanelStyle() {
        const style = this._settings.get_string('panel-style');
        // Progress and results stay readable even in icon-only mode.
        const status = this._panelLabel.text !== 'Magic';
        this._panelIcon.visible = style !== 'text';
        this._panelLabel.visible = style !== 'icon' || status;
    }

    _applySettings() {
        const theme = this._settings.get_string('theme');
        THEMES.forEach(name => this._card.remove_style_class_name(`fm-theme-${name}`));
        this._card.add_style_class_name(`fm-theme-${theme}`);
        this._replace.checked = this._settings.get_boolean('replace-original');
        this._applyPanelStyle();
        if (!this._busy)
            this._render();
    }

    // Starts with the type icon and swaps in a picture once it is ready.
    _preview(file, size) {
        const icon = new St.Icon({gicon: this._icon(iconFor(file))});
        icon.icon_size = size;
        let alive = true;
        icon.connect('destroy', () => (alive = false));
        thumbnail(file, this._cancellable).then(picture => {
            if (alive && picture)
                icon.gicon = Gio.FileIcon.new(picture);
        }).catch(() => {
            // No preview for this file: keep the type icon.
        });
        return icon;
    }

    _bigPreview(file) {
        const text = textPreview(file);
        return text ? label(text, 'fm-text-preview') : this._preview(file, 160);
    }

    _stopHover() {
        if (this._hoverId)
            GLib.Source.remove(this._hoverId);
        this._hoverId = 0;
    }

    _buildMenu() {
        const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        const root = column('fm-card');
        this._card = root;
        root.add_child(label('File Magic', 'fm-title'));

        const tabs = new St.BoxLayout({style_class: 'fm-row'});
        root.add_child(tabs);
        const card = column('fm-page');

        const zone = column('fm-zone');
        this._picture = new St.Bin({style_class: 'fm-picture'});
        this._names = label('', 'fm-names');
        zone.add_child(this._picture);
        zone.add_child(this._names);
        card.add_child(zone);

        this._list = column('fm-list');
        card.add_child(new St.ScrollView({
            style_class: 'fm-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            child: this._list,
        }));

        this._convertButton = new St.Button({style_class: 'fm-convert', can_focus: true});
        this._convertButton.connect('clicked', () => this._convertAll());
        card.add_child(this._convertButton);

        this._replace = new St.Button({
            style_class: 'fm-toggle',
            toggle_mode: true,
            can_focus: true,
        });
        const describe = () => {
            this._replace.label = this._replace.checked
                ? 'Replace original: ON (old one goes to Trash)'
                : 'Replace original: OFF (keep both)';
        };
        this._replace.connect('notify::checked', describe);
        describe();
        card.add_child(this._replace);
        this._status = label('', 'fm-status');
        card.add_child(this._status);

        const scrolled = child => new St.ScrollView({
            style_class: 'fm-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            child,
        });
        const pages = {
            Convert: card,
            Settings: scrolled(settingsPage(this._settings, this.metadata)),
            About: aboutPage(this.metadata, () => this._indicator.menu.close()),
        };
        const buttons = {};
        const show = active => {
            for (const [name, page] of Object.entries(pages)) {
                page.visible = name === active;
                if (name === active)
                    buttons[name].add_style_class_name('fm-tab-active');
                else
                    buttons[name].remove_style_class_name('fm-tab-active');
            }
        };
        for (const [name, page] of Object.entries(pages)) {
            buttons[name] = button(TAB_LABELS[name] ?? name, 'fm-tab', () => show(name));
            tabs.add_child(buttons[name]);
            root.add_child(page);
        }
        show('Convert');

        item.add_child(root);
        this._indicator.menu.addMenuItem(item);
        this._showFiles([]);
    }

    _readClipboard() {
        const clipboard = St.Clipboard.get_default();
        const cancellable = this._cancellable;
        // Apps announce copied files under different types; plain text comes last.
        const types = ['text/uri-list', 'x-special/gnome-copied-files', 'code/file-list'];

        const show = text => {
            if (cancellable.is_cancelled() || this._busy)
                return false;
            const files = (text ?? '').split(/\r?\n/)
                .map(line => line.trim().replace(/^(['"])(.*)\1$/, '$2')
                    .replace(/^~(?=\/)/, GLib.get_home_dir()))
                .filter(line => line.startsWith('file://') || line.startsWith('/'))
                .map(line => Gio.File.new_for_commandline_arg(line))
                .filter(file => file.get_path() &&
                    file.query_file_type(Gio.FileQueryInfoFlags.NONE, null) === Gio.FileType.REGULAR);
            this._showFiles(files);
            return files.length > 0;
        };

        const tryType = index => {
            if (cancellable.is_cancelled())
                return;
            if (index === types.length) {
                clipboard.get_text(St.ClipboardType.CLIPBOARD, (_c, text) => show(text));
                return;
            }
            clipboard.get_content(St.ClipboardType.CLIPBOARD, types[index], (_c, bytes) => {
                const data = bytes?.get_data();
                if (!data?.length || !show(new TextDecoder().decode(data)))
                    tryType(index + 1);
            });
        };
        tryType(0);
    }

    _showFiles(files) {
        this._files = files;
        this._choices.clear();
        this._expanded = null;

        const names = files.length === 1 ? files[0].get_basename() : `${files.length} files`;
        this._picture.child = files.length === 1
            ? this._bigPreview(files[0]) : this._bigIcon('wand');
        this._names.text = files.length ? names : IDLE_TEXT;

        for (const file of files) {
            const format = this._preferred(file);
            if (files.length > 1 && format)
                this._choices.set(file.get_uri(), format);
        }

        if (!files.length)
            this._status.text = 'No files, no magic 🎩';
        else if (files.every(file => !formatsFor(file).length))
            this._status.text = 'My wand is confused 😵 I can\'t convert these.';
        else if (files.length === 1)
            this._status.text = 'Turn it into… 👇';
        else
            this._status.text = 'Pick formats, then hit Convert 👇';
        this._render();
    }

    // Last used in this session first, then the default from Settings.
    _preferred(file) {
        const kind = kindOf(file);
        const formats = formatsFor(file);
        const defaults = this._settings.get_value('default-formats').deepUnpack();
        return [this._lastUsed.get(kind), defaults[kind]].find(format => formats.includes(format));
    }

    // Files that accept the same formats share one group.
    _groups() {
        const groups = new Map();
        for (const file of this._files) {
            const formats = formatsFor(file);
            const key = formats.join();
            if (!groups.has(key))
                groups.set(key, {formats, files: []});
            groups.get(key).files.push(file);
        }
        return [...groups.values()];
    }

    _render() {
        this._list.destroy_all_children();

        for (const {formats, files} of this._groups()) {
            if (!formats.length) {
                for (const file of files)
                    this._list.add_child(label(`${file.get_basename()} (can't convert)`, 'fm-skipped'));
                continue;
            }

            if (this._files.length === 1) {
                // A single file converts in one click.
                this._list.add_child(chipGrid(formats, this._preferred(files[0]), format => {
                    this._choices.set(files[0].get_uri(), format);
                    this._convertAll();
                }));
                continue;
            }

            if (files.length > 1) {
                const chosen = new Set(files.map(file => this._choices.get(file.get_uri())));
                this._list.add_child(label(`All ${files.length} ${iconFor(files[0])} files →`, 'fm-heading'));
                this._list.add_child(chipGrid(formats, chosen.size === 1 ? [...chosen][0] : null, format => {
                    files.forEach(file => this._choices.set(file.get_uri(), format));
                    this._expanded = null;
                    this._render();
                }));
            }
            files.forEach(file => this._addFileRow(file, formats));
        }

        const count = this._choices.size;
        if (this._files.length > 1)
            this._names.text = `${this._files.length} files · ${count} to convert`;
        this._convertButton.label = count ? `Convert ${count} file${count > 1 ? 's' : ''} ✨` : 'Choose a format first';
        this._convertButton.reactive = count > 0;
        this._convertButton.opacity = count > 0 ? 255 : 120;
        this._convertButton.visible = this._files.length > 1;
    }

    _addFileRow(file, formats) {
        const uri = file.get_uri();
        const choice = this._choices.get(uri);

        const content = new St.BoxLayout({style_class: 'fm-file-content'});
        content.add_child(this._preview(file, 40));
        const name = new St.Label({
            text: file.get_basename(),
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        name.clutter_text.ellipsize = Pango.EllipsizeMode.MIDDLE;
        content.add_child(name);
        content.add_child(new St.Label({
            text: `${choice?.toUpperCase() ?? 'skip'} ▾`,
            style_class: choice ? 'fm-badge fm-badge-set' : 'fm-badge',
        }));

        const row = new St.Button({style_class: 'fm-file', child: content, can_focus: true, x_expand: true});
        row.connect('clicked', () => {
            this._expanded = this._expanded === uri ? null : uri;
            this._render();
        });
        this._list.add_child(row);

        if (this._expanded === uri) {
            this._list.add_child(new St.Bin({child: this._bigPreview(file)}));
            this._list.add_child(chipGrid(['skip', ...formats], choice ?? 'skip', format => {
                if (format === 'skip')
                    this._choices.delete(uri);
                else
                    this._choices.set(uri, format);
                this._expanded = null;
                this._render();
            }));
        }
    }

    async _convertAll() {
        const cancellable = this._cancellable;
        const replace = this._replace.checked;
        const jobs = this._files
            .map(file => [file, this._choices.get(file.get_uri())])
            .filter(([, format]) => format);
        const controls = [this._list, this._convertButton, this._replace];
        const failures = [];
        this._busy = true;
        controls.forEach(widget => widget.hide());

        for (const [index, [file, format]] of jobs.entries()) {
            this._picture.child = this._bigIcon('wand');
            this._status.text = `Abracadabra… ${index + 1}/${jobs.length} 🐇`;
            this._setPanel('wand', `${index + 1}/${jobs.length}`);
            try {
                await convert(file, format, replace, cancellable);
                this._lastUsed?.set(kindOf(file), format);
            } catch (error) {
                failures.push(`${file.get_basename()}: ${error.message}`);
            }
            if (cancellable.is_cancelled())
                return;
        }

        this._busy = false;
        const done = jobs.length - failures.length;
        this._setPanel(failures.length ? 'error' : 'done',
            failures.length ? `${done} done, ${failures.length} failed` : `${done} done`);
        controls.forEach(widget => widget.show());
        // Trashed originals can't be converted again.
        if (replace)
            this._showFiles([]);
        else
            this._render();
        this._picture.child = this._bigIcon(failures.length ? 'error' : 'done');
        this._status.text = failures.join('\n') ||
            (replace ? 'Ta-da! Originals are in the Trash ♻️' : 'Ta-da! Saved next to the originals ✨');
        if (!this._indicator.menu.isOpen)
            Main.notify('File Magic', this._status.text);
    }
}
