// SPDX-License-Identifier: GPL-3.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';

import {formatsOfKind} from './convert.js';
import {button, chipGrid, column, label} from './widgets.js';

export const THEMES = ['purple', 'blue', 'green', 'orange', 'pink'];
const PANEL_STYLES = ['icon', 'text', 'both'];
const KINDS = {
    image: 'Images', video: 'Videos', audio: 'Audio', font: 'Fonts', pdf: 'PDF',
    word: 'Documents', markdown: 'Markdown', sheet: 'Sheets', slides: 'Slides',
};

export function settingsPage(settings, metadata) {
    const page = column('fm-page');
    let expanded = null;

    const render = () => {
        page.destroy_all_children();
        const section = (title, values, key) => {
            page.add_child(label(title, 'fm-heading'));
            page.add_child(chipGrid(values, settings.get_string(key),
                value => settings.set_string(key, value)));
        };
        section('Theme', THEMES, 'theme');
        section('Top bar button', PANEL_STYLES, 'panel-style');

        const toggle = (title, key) => {
            const on = settings.get_boolean(key);
            page.add_child(button(`${title}: ${on ? 'ON' : 'OFF'}`, 'fm-option',
                () => settings.set_boolean(key, !on)));
        };
        toggle('Open on hover', 'open-on-hover');
        toggle('Replace original by default', 'replace-original');

        page.add_child(label('Default formats', 'fm-heading'));
        const defaults = settings.get_value('default-formats').deepUnpack();
        for (const [kind, title] of Object.entries(KINDS)) {
            page.add_child(button(`${title}: ${defaults[kind]?.toUpperCase() ?? 'none'} ▾`, 'fm-option', () => {
                expanded = expanded === kind ? null : kind;
                render();
            }));
            if (expanded !== kind)
                continue;
            page.add_child(chipGrid(['none', ...formatsOfKind(kind)], defaults[kind] ?? 'none', format => {
                const next = {...defaults, [kind]: format};
                if (format === 'none')
                    delete next[kind];
                expanded = null;
                settings.set_value('default-formats', new GLib.Variant('a{ss}', next));
            }));
        }

        page.add_child(label('Extension updates', 'fm-heading'));
        updateSection(page, metadata);

        page.add_child(button('Reset all settings', 'fm-option',
            () => settings.list_keys().forEach(key => settings.reset(key))));
    };

    const changedId = settings.connect('changed', render);
    page.connect('destroy', () => settings.disconnect(changedId));
    render();
    return page;
}

function run(argv) {
    const process = Gio.Subprocess.new(argv,
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
    return new Promise((resolve, reject) => {
        process.communicate_utf8_async(null, null, (source, result) => {
            try {
                const [, stdout, stderr] = source.communicate_utf8_finish(result);
                if (source.get_successful())
                    resolve(stdout);
                else
                    reject(new Error((stderr || stdout).trim().split('\n').pop() || 'Command failed'));
            } catch (error) {
                reject(error);
            }
        });
    });
}

async function download(uri) {
    const session = new Soup.Session();
    const message = Soup.Message.new('GET', uri);
    if (!message)
        throw new Error('Invalid update address');
    const bytes = await session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null);
    if (message.get_status() !== Soup.Status.OK)
        throw new Error(`GitHub replied ${message.get_status()}`);
    return bytes.get_data();
}

// Pulls the latest main branch from GitHub and copies it over the installed extension.
async function updateFromGitHub(metadata) {
    const temp = GLib.build_filenamev([
        GLib.get_tmp_dir(),
        `file-magic-update-${GLib.uuid_string_random()}`,
    ]);
    GLib.mkdir_with_parents(temp, 0o700);
    try {
        const archive = GLib.build_filenamev([temp, 'main.tar.gz']);
        const data = await download(`${metadata.url}/archive/refs/heads/main.tar.gz`);
        GLib.file_set_contents(archive, data);

        const source = GLib.build_filenamev([temp, 'source']);
        GLib.mkdir_with_parents(source, 0o755);
        await run(['tar', '-xzf', archive, '-C', source, '--strip-components=1']);

        const dest = GLib.build_filenamev([
            GLib.get_user_data_dir(),
            'gnome-shell',
            'extensions',
            metadata.uuid,
        ]);
        GLib.mkdir_with_parents(dest, 0o755);
        await run(['cp', '-a', `${source}/.`, dest]);

        const schemas = GLib.build_filenamev([dest, 'schemas']);
        if (GLib.file_test(schemas, GLib.FileTest.IS_DIR))
            await run([GLib.find_program_in_path('glib-compile-schemas') ?? 'glib-compile-schemas',
                schemas]);
    } finally {
        await run(['rm', '-rf', temp]).catch(() => {});
    }
}

function updateSection(page, metadata) {
    const updateStatus = label('', 'fm-status');
    const updateButton = button('Update extension from GitHub ⟳', 'fm-option', async () => {
        updateButton.reactive = false;
        updateButton.opacity = 120;
        updateStatus.text = 'Updating from GitHub…';
        try {
            await updateFromGitHub(metadata);
            updateStatus.text = 'Updated! Log out and back in to use the new version.';
        } catch (error) {
            updateStatus.text = `Update failed: ${error.message}`;
        }
        updateButton.reactive = true;
        updateButton.opacity = 255;
    });
    page.add_child(updateButton);
    page.add_child(updateStatus);
}

export function aboutPage(metadata, onOpen) {
    const page = column('fm-page');
    page.add_child(label(`File Magic ${metadata['version-name']}`, 'fm-title'));
    page.add_child(label('Everything happens right inside this panel — no extra app window. Copy files, open the Magic button and convert in one click.', 'fm-status'));
    page.add_child(label('Made by MohammadMosavat · GPL-3.0-or-later', 'fm-status'));

    page.add_child(label('Extension updates', 'fm-heading'));
    updateSection(page, metadata);

    const links = [
        ['Source code', metadata.url],
        ['Report a problem', `${metadata.url}/issues`],
        ['My GitHub', 'https://github.com/MohammadMosavat'],
    ];
    for (const [title, uri] of links) {
        page.add_child(button(`${title} ↗`, 'fm-option', () => {
            onOpen();
            Gio.AppInfo.launch_default_for_uri(uri, global.create_app_launch_context(0, -1));
        }));
    }
    return page;
}
