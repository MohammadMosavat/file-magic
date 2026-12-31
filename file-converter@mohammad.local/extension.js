import Gio from "gi://Gio";
import St from "gi://St";

import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";

export default class FileMagicExtension extends Extension {
  enable() {
    this._indicator = new PanelMenu.Button(0.0, "File Magic", false);

    const box = new St.BoxLayout({
      style_class: "panel-status-menu-box",
    });

    const icon = new St.Icon({
      icon_name: "document-save-symbolic",
      style_class: "system-status-icon",
    });

    const label = new St.Label({
      text: "Magic",
    });

    box.add_child(icon);
    box.add_child(label);

    this._indicator.add_child(box);

    const openItem = new PopupMenu.PopupMenuItem("Open File Magic");

    openItem.connect("activate", () => {
      this._launch();
    });

    this._indicator.menu.addMenuItem(openItem);

    Main.panel.addToStatusArea(this.uuid, this._indicator, 0, "right");
  }

  _launch() {
    const appPath = this.dir.get_child("file-magic.py").get_path();

    try {
      Gio.Subprocess.new(["python3", appPath], Gio.SubprocessFlags.NONE);
    } catch (error) {
      Main.notify("File Magic could not start", error.message);

      logError(error);
    }
  }

  disable() {
    if (this._indicator) {
      this._indicator.destroy();
      this._indicator = null;
    }
  }
}
