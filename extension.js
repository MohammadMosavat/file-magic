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

import {convert, formatsFor, iconFor} from './convert.js';

const HOVER_DELAY_MS = 250;
const PER_ROW = 4;
const IDLE_TEXT = 'Feed me files! Select them, press Ctrl+C, then come back 🍽️';

const column = styleClass => new St.BoxLayout({
    style_class: styleClass,
    orientation: Clutter.Orientation.VERTICAL,
});

function label(text, styleClass) {
    const widget = new St.Label({text, style_class: styleClass});
    widget.clutter_text.line_wrap = true;
    widget.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return widget;
}

export default class FileMagicExtension extends Extension {
    _icon(name) {
        return Gio.icon_new_for_string(`${this.path}/icons/${name}-symbolic.svg`);
    }

    enable() {
        this._files = [];
        this._busy = false;
        this._hoverId = 0;
        this._cancellable = new Gio.Cancellable();

        this._indicator = new PanelMenu.Button(0.5, 'File Magic');
        const button = new St.BoxLayout({style_class: 'panel-status-menu-box'});
        button.add_child(new St.Icon({
            gicon: this._icon('wand'),
            style_class: 'system-status-icon',
        }));
        button.add_child(new St.Label({
            text: 'Magic',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        this._indicator.add_child(button);
        this._buildMenu();

        this._indicator.connect('enter-event', () => {
            this._stopHover();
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
            if (open && !this._busy)
                this._readClipboard();
        });

        Main.panel.addToStatusArea(this.uuid, this._indicator, 0, 'right');
    }

    disable() {
        this._stopHover();
        this._cancellable.cancel();
        this._cancellable = null;
        this._indicator.destroy();
        this._indicator = null;
        this._files = [];
    }

    _stopHover() {
        if (this._hoverId)
            GLib.Source.remove(this._hoverId);
        this._hoverId = 0;
    }

    _buildMenu() {
        const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        const card = column('fm-card');
        card.add_child(label('File Magic', 'fm-title'));

        const zone = column('fm-zone');
        this._picture = new St.Icon({style_class: 'fm-picture'});
        this._names = label('', 'fm-names');
        zone.add_child(this._picture);
        zone.add_child(this._names);
        card.add_child(zone);

        this._chips = column('fm-chips');
        card.add_child(this._chips);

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

        item.add_child(card);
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
        this._chips.destroy_all_children();
        const formats = formatsFor(files);

        this._picture.gicon = this._icon(files.length ? iconFor(files[0]) : 'wand');
        const names = files.slice(0, 3).map(file => file.get_basename());
        if (files.length > 3)
            names.push(`…and ${files.length - 3} more`);
        this._names.text = names.join('\n') || IDLE_TEXT;

        if (!files.length)
            this._status.text = 'No files, no magic 🎩';
        else if (!formats.length)
            this._status.text = 'My wand is confused 😵 Copy supported files of one type.';
        else
            this._status.text = 'Turn it into… 👇';

        let row;
        formats.forEach((format, index) => {
            if (index % PER_ROW === 0) {
                row = new St.BoxLayout({style_class: 'fm-row'});
                this._chips.add_child(row);
            }
            const chip = new St.Button({
                label: format.toUpperCase(),
                style_class: 'fm-chip',
                can_focus: true,
                x_expand: true,
            });
            chip.connect('clicked', () => this._convertAll(format));
            row.add_child(chip);
        });
    }

    async _convertAll(format) {
        const cancellable = this._cancellable;
        const files = this._files;
        const replace = this._replace.checked;
        const failures = [];
        this._busy = true;
        this._chips.hide();
        this._replace.hide();

        for (const [index, file] of files.entries()) {
            this._picture.gicon = this._icon('wand');
            this._status.text = `Abracadabra… ${index + 1}/${files.length} 🐇`;
            try {
                await convert(file, format, replace, cancellable);
            } catch (error) {
                failures.push(`${file.get_basename()}: ${error.message}`);
            }
            if (cancellable.is_cancelled())
                return;
        }

        this._busy = false;
        // Trashed originals can't be converted again.
        if (replace) {
            this._files = [];
            this._chips.destroy_all_children();
        }
        this._chips.show();
        this._replace.show();
        this._picture.gicon = this._icon(failures.length ? 'error' : 'done');
        this._status.text = failures.join('\n') || (replace ? 'Ta-da! Originals are in the Trash ♻️' : 'Ta-da! Saved next to the original ✨');
        if (!this._indicator.menu.isOpen)
            Main.notify('File Magic', this._status.text);
    }
}
