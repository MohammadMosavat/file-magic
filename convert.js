// SPDX-License-Identifier: GPL-3.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const IMAGE = ['png', 'jpg', 'webp', 'avif', 'gif', 'ico', 'bmp', 'tiff'];
const AUDIO = ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac', 'opus', 'aiff'];
const GROUPS = {
    image: {icon: 'image', from: [...IMAGE, 'jpeg', 'tif', 'heic', 'svg'], to: [...IMAGE, 'svg']},
    video: {icon: 'video', from: ['mp4', 'mkv', 'mov', 'avi', 'webm', 'flv', 'm4v'], to: ['mp4', 'webm', 'mkv', 'mov', 'gif', ...AUDIO]},
    audio: {icon: 'audio', from: [...AUDIO, 'wma'], to: AUDIO},
    font: {icon: 'font', from: ['ttf', 'otf', 'woff2'], to: ['woff2', 'ttf']},
    word: {icon: 'document', from: ['doc', 'docx', 'odt', 'rtf', 'txt'], to: ['pdf', 'docx', 'odt', 'rtf', 'txt']},
    sheet: {icon: 'document', from: ['xls', 'xlsx', 'ods', 'csv'], to: ['pdf', 'xlsx', 'ods', 'csv']},
    slides: {icon: 'document', from: ['ppt', 'pptx', 'odp'], to: ['pdf', 'pptx', 'odp']},
    markdown: {icon: 'document', from: ['md', 'markdown'], to: ['html', 'docx', 'odt', 'pdf', 'txt']},
};

const extensionOf = file => file.get_basename().split('.').pop().toLowerCase();
const stemOf = file => file.get_basename().replace(/\.[^.]+$/, '');
const groupOf = file => Object.keys(GROUPS).find(name => GROUPS[name].from.includes(extensionOf(file)));

export const iconFor = file => GROUPS[groupOf(file)]?.icon ?? 'error';

export function formatsFor(files) {
    const group = files.length ? groupOf(files[0]) : null;
    if (!group || files.some(file => groupOf(file) !== group))
        return [];
    let formats = GROUPS[group].to;
    // WOFF2 can only be unpacked, and TTF/OTF can only be packed.
    if (group === 'font')
        formats = files.every(file => extensionOf(file) === 'woff2') ? ['ttf'] : ['woff2'];
    return formats.filter(format => files.every(file => extensionOf(file) !== format));
}

function findTool(...names) {
    const path = names.map(name => GLib.find_program_in_path(name)).find(Boolean);
    if (!path)
        throw new Error(`Please install ${names[0]}`);
    return path;
}

function run(argv, cancellable) {
    const process = Gio.Subprocess.new(argv,
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
    return new Promise((resolve, reject) => {
        const cancelId = cancellable?.connect(() => process.force_exit()) ?? 0;
        process.communicate_utf8_async(null, null, (source, result) => {
            if (cancelId)
                cancellable.disconnect(cancelId);
            try {
                const [, stdout, stderr] = source.communicate_utf8_finish(result);
                if (source.get_successful())
                    resolve();
                else
                    reject(new Error((stderr || stdout).trim().split('\n').pop()));
            } catch (error) {
                reject(error);
            }
        });
    });
}

function commandFor(input, output, format, workDir) {
    const source = input.get_path();
    const target = output?.get_path();
    const group = groupOf(input);

    if (group === 'image') {
        const animated = ['gif', 'webp'].includes(extensionOf(input));
        const args = [findTool('magick', 'convert'), animated ? source : `${source}[0]`];
        if (['jpg', 'bmp'].includes(format))
            args.push('-background', 'white', '-alpha', 'remove');
        if (format === 'ico')
            args.push('-resize', '256x256', '-define', 'icon:auto-resize=64,48,32,16');
        return [...args, target];
    }
    if (group === 'video' || group === 'audio') {
        const args = [findTool('ffmpeg'), '-nostdin', '-i', source];
        if (AUDIO.includes(format))
            args.push('-vn');
        if (format === 'mp4')
            args.push('-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2');
        return [...args, target];
    }
    if (group === 'font') {
        const action = format === 'woff2' ? 'compress' : 'decompress';
        return [findTool('fonttools'), 'ttLib.woff2', action, '-o', target, source];
    }
    if (group === 'markdown')
        return [findTool('pandoc'), '-s', source, ...format === 'txt' ? ['-t', 'plain'] : [], '-o', target];

    const profile = workDir.get_child('profile').get_uri();
    return [findTool('soffice'), `-env:UserInstallation=${profile}`, '--headless',
        '--convert-to', format, '--outdir', workDir.get_path(), source];
}

// Wraps the picture inside an SVG file; it does not trace it into vector paths.
async function writeSvg(input, output, workDir, cancellable) {
    const png = workDir.get_child('embedded.png');
    await run(commandFor(input, png, 'png', workDir), cancellable);
    const data = await new Promise((resolve, reject) => {
        png.load_contents_async(cancellable, (file, result) => {
            try {
                resolve(file.load_contents_finish(result)[1]);
            } catch (error) {
                reject(error);
            }
        });
    });
    const header = new DataView(data.buffer, data.byteOffset);
    const width = header.getUint32(16);
    const height = header.getUint32(20);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
        `<image width="${width}" height="${height}" href="data:image/png;base64,${GLib.base64_encode(data)}"/></svg>`;
    await new Promise((resolve, reject) => {
        output.replace_contents_bytes_async(new GLib.Bytes(new TextEncoder().encode(svg)),
            null, false, Gio.FileCreateFlags.NONE, cancellable, (file, result) => {
                try {
                    resolve(file.replace_contents_finish(result));
                } catch (error) {
                    reject(error);
                }
            });
    });
}

// rsvg-convert renders SVGs reliably, so ImageMagick only ever sees a PNG.
async function renderSvg(input, workDir, cancellable) {
    const png = workDir.get_child('rendered.png');
    await run([findTool('rsvg-convert'), '-o', png.get_path(), input.get_path()], cancellable);
    return png;
}

// Pandoc needs LaTeX to write PDF, so go through DOCX and LibreOffice instead.
async function writeMarkdownPdf(input, workDir, cancellable) {
    const docx = workDir.get_child(`${stemOf(input)}.docx`);
    await run(commandFor(input, docx, 'docx', workDir), cancellable);
    await run(commandFor(docx, null, 'pdf', workDir), cancellable);
}

export async function convert(input, format, replace, cancellable) {
    const folder = input.get_parent();
    // Working next to the original makes the final move an instant rename.
    const workDir = folder.get_child(`.file-magic-${GLib.uuid_string_random()}`);
    workDir.make_directory(null);
    try {
        const output = workDir.get_child(`${stemOf(input)}.${format}`);
        if (format === 'svg')
            await writeSvg(input, output, workDir, cancellable);
        else if (format === 'pdf' && groupOf(input) === 'markdown')
            await writeMarkdownPdf(input, workDir, cancellable);
        else if (extensionOf(input) === 'svg')
            await run(commandFor(await renderSvg(input, workDir, cancellable), output, format, workDir), cancellable);
        else
            await run(commandFor(input, output, format, workDir), cancellable);
        let destination = folder.get_child(`${stemOf(input)}.${format}`);
        for (let i = 1; destination.query_exists(null); i++)
            destination = folder.get_child(`${stemOf(input)} (${i}).${format}`);
        output.move(destination, Gio.FileCopyFlags.NONE, null, null);
        // Trash rather than delete, so the previous version can be restored.
        if (replace)
            input.trash(null);
    } finally {
        // The folder only holds our own temporary files.
        await run(['rm', '-rf', workDir.get_path()]);
    }
}
