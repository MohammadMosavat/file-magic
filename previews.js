// SPDX-License-Identifier: GPL-3.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const TEXT_TYPES = /\.(txt|md|markdown|csv|html)$/i;

function run(argv, cancellable) {
    const process = Gio.Subprocess.new(argv,
        Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
    return new Promise((resolve, reject) => {
        process.wait_check_async(cancellable, (source, result) => {
            try {
                resolve(source.wait_check_finish(result));
            } catch (error) {
                reject(error);
            }
        });
    });
}

// Returns a picture for the file, or null when there is none.
export async function thumbnail(file, cancellable) {
    const info = file.query_info('thumbnail::path,standard::content-type,time::modified',
        Gio.FileQueryInfoFlags.NONE, null);
    const type = info.get_content_type() ?? '';
    const existing = info.get_attribute_byte_string('thumbnail::path');
    if (existing)
        return Gio.File.new_for_path(existing);
    if (type.startsWith('image/'))
        return file;
    if (!type.startsWith('video/') && type !== 'application/pdf')
        return null;

    const cache = GLib.build_filenamev([GLib.get_user_cache_dir(), 'file-magic']);
    GLib.mkdir_with_parents(cache, 0o700);
    const key = GLib.compute_checksum_for_string(GLib.ChecksumType.MD5,
        `${file.get_uri()}${info.get_attribute_uint64('time::modified')}`, -1);
    const output = Gio.File.new_for_path(`${cache}/${key}.png`);

    if (!output.query_exists(null)) {
        const argv = type === 'application/pdf'
            ? ['pdftoppm', '-png', '-singlefile', '-scale-to', '320', file.get_path(), `${cache}/${key}`]
            : ['ffmpeg', '-y', '-nostdin', '-i', file.get_path(), '-frames:v', '1', '-vf', 'scale=320:-2', output.get_path()];
        await run(argv, cancellable);
    }
    return output;
}

export function textPreview(file) {
    if (!TEXT_TYPES.test(file.get_basename()))
        return null;
    const stream = file.read(null);
    const bytes = stream.read_bytes(400, null).get_data();
    stream.close(null);
    return new TextDecoder().decode(bytes).split('\n').slice(0, 5).join('\n');
}
