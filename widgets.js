// SPDX-License-Identifier: GPL-3.0-or-later
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

const PER_ROW = 4;

export const column = styleClass => new St.BoxLayout({
    style_class: styleClass,
    orientation: Clutter.Orientation.VERTICAL,
});

export function label(text, styleClass) {
    const widget = new St.Label({text, style_class: styleClass});
    widget.clutter_text.line_wrap = true;
    widget.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return widget;
}

export function button(text, styleClass, onClick) {
    const widget = new St.Button({
        label: text,
        style_class: styleClass,
        can_focus: true,
        x_expand: true,
    });
    widget.connect('clicked', onClick);
    return widget;
}

export function chipGrid(values, selected, onPick) {
    const grid = column('fm-chips');
    let row;
    values.forEach((value, index) => {
        if (index % PER_ROW === 0) {
            row = new St.BoxLayout({style_class: 'fm-row'});
            grid.add_child(row);
        }
        const style = value === selected ? 'fm-chip fm-chip-selected' : 'fm-chip';
        row.add_child(button(value.toUpperCase(), style, () => onPick(value)));
    });
    return grid;
}
