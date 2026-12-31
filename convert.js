// SPDX-License-Identifier: GPL-3.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const IMAGE = ['png', 'jpg', 'webp', 'avif', 'gif', 'ico', 'bmp', 'tiff',
    'tga', 'pcx', 'ppm', 'pgm', 'pbm', 'xbm', 'xpm', 'psd', 'jp2'];
const AUDIO = ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac', 'opus', 'aiff', 'wma', 'ac3', 'au'];
const AUDIO_IN = [...AUDIO, 'ape', 'wv', 'mka'];
const VIDEO = ['mp4', 'webm', 'mkv', 'mov', 'avi', 'flv', 'm4v', 'gif', 'mpg', 'wmv', '3gp', 'ogv', 'ts'];
const VIDEO_IN = [...VIDEO, 'm2ts', 'mts', 'vob', 'asf', 'rm', 'rmvb'];
const TEXT = ['pdf', 'docx', 'doc', 'odt', 'rtf', 'txt', 'md', 'html', 'epub'];
const GROUPS = {
    image: {icon: 'image', from: [...IMAGE, 'heic', 'svg'], to: [...IMAGE, 'heic', 'svg', 'pdf']},
    video: {icon: 'video', from: VIDEO_IN, to: [...VIDEO, ...AUDIO]},
    audio: {icon: 'audio', from: AUDIO_IN, to: AUDIO},
    font: {icon: 'font', from: ['ttf', 'otf', 'woff2'], to: ['woff2', 'ttf', 'otf']},
    pdf: {icon: 'document', from: ['pdf'], to: ['docx', 'doc', 'odt', 'rtf', 'txt', 'md', 'html', 'epub', 'pptx', 'ppt', 'odp', 'xlsx', 'xls', 'ods', 'csv', 'png', 'jpg']},
    word: {icon: 'document', from: ['doc', 'docx', 'odt', 'rtf', 'txt'], to: TEXT},
    markdown: {icon: 'document', from: ['md', 'html', 'epub'], to: TEXT},
    sheet: {icon: 'document', from: ['xls', 'xlsx', 'ods', 'csv'], to: ['pdf', 'xlsx', 'xls', 'ods', 'csv', 'html', 'txt']},
    slides: {icon: 'document', from: ['ppt', 'pptx', 'odp'], to: ['pdf', 'pptx', 'ppt', 'odp', 'html']},
};
const ALIASES = {
    jpeg: 'jpg', tif: 'tiff', markdown: 'md', htm: 'html',
    aif: 'aiff', aifc: 'aiff', mpeg: 'mpg',
};

const extensionOf = file => file.get_basename().split('.').pop().toLowerCase();
const typeOf = file => ALIASES[extensionOf(file)] ?? extensionOf(file);
const stemOf = file => file.get_basename().replace(/\.[^.]+$/, '');
const groupOf = file => {
    const type = typeOf(file);
    return Object.keys(GROUPS).find(name => GROUPS[name].from.includes(type));
};

export const kindOf = file => groupOf(file);
export const formatsOfKind = kind => GROUPS[kind].to;
export const iconFor = file => GROUPS[groupOf(file)]?.icon ?? 'error';

export function formatsFor(file) {
    const group = groupOf(file);
    if (!group)
        return [];
    // A font can only be packed into WOFF2 or unpacked from it.
    if (group === 'font')
        return extensionOf(file) === 'woff2' ? [isCff(file) ? 'otf' : 'ttf'] : ['woff2'];
    return GROUPS[group].to.filter(format => format !== typeOf(file));
}

// A WOFF2 header stores which kind of font is inside.
function isCff(file) {
    const stream = file.read(null);
    const header = stream.read_bytes(8, null).get_data();
    stream.close(null);
    return new TextDecoder().decode(header.slice(4, 8)) === 'OTTO';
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
    const args = [findTool('soffice'), `-env:UserInstallation=${profile}`, '--headless'];
    if (group === 'pdf')
        args.push(`--infilter=${format === 'pptx' ? 'impress' : 'writer'}_pdf_import`);
    return [...args, '--convert-to', format, '--outdir', workDir.get_path(), source];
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

// Runs one conversion step inside the temporary folder and returns the result.
async function step(input, format, workDir, cancellable) {
    const output = workDir.get_child(`${stemOf(input)}.${format}`);
    await run(commandFor(input, output, format, workDir), cancellable);
    return output;
}

async function toDocument(input, format, workDir, cancellable) {
    const group = groupOf(input);
    const type = typeOf(input);

    if (group === 'pdf' && format === 'txt') {
        const output = workDir.get_child(`${stemOf(input)}.txt`);
        await run([findTool('pdftotext'), '-layout', input.get_path(), output.get_path()], cancellable);
        return output;
    }

    // Pandoc handles Markdown, HTML and EPUB, but cannot read PDF, DOC or RTF.
    const pandocOutput = ['md', 'html', 'epub'].includes(format);
    if (group !== 'markdown' && !pandocOutput)
        return step(input, format, workDir, cancellable);

    let source = input;
    if (group !== 'markdown' && !['docx', 'odt', 'txt'].includes(type))
        source = await step(input, 'docx', workDir, cancellable);

    // LibreOffice writes the formats Pandoc can't (or would need LaTeX for).
    const viaDocx = ['pdf', 'doc'].includes(format);
    const output = workDir.get_child(`${stemOf(input)}.${viaDocx ? 'docx' : format}`);
    const args = [findTool('pandoc'), '-s', source.get_path(), '-o', output.get_path()];
    if (typeOf(source) === 'txt')
        args.push('-f', 'markdown');
    if (format === 'txt')
        args.push('-t', 'plain');
    if (format === 'html')
        args.push('--embed-resources');
    await run(args, cancellable);
    return viaDocx ? step(output, format, workDir, cancellable) : output;
}

async function toImage(input, format, workDir, cancellable) {
    const source = extensionOf(input) === 'svg'
        ? await renderSvg(input, workDir, cancellable) : input;
    const output = workDir.get_child(`${stemOf(input)}.${format}`);

    if (format === 'svg') {
        await writeSvg(source, output, workDir, cancellable);
    } else if (format === 'heic') {
        const png = typeOf(source) === 'png' ? source : await step(source, 'png', workDir, cancellable);
        await run([findTool('heif-enc'), png.get_path(), '-o', output.get_path()], cancellable);
    } else {
        await run(commandFor(source, output, format, workDir), cancellable);
    }
    return output;
}

// One image per PDF page; several pages are kept together in a folder.
async function pdfToImages(input, format, workDir, cancellable) {
    const pages = workDir.get_child('pages');
    pages.make_directory(null);
    await run([findTool('pdftoppm'), format === 'jpg' ? '-jpeg' : '-png', '-r', '150',
        input.get_path(), pages.get_child('page').get_path()], cancellable);

    const children = pages.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    const first = children.next_file(null);
    const several = children.next_file(null) !== null;
    children.close(null);
    return several ? pages : pages.get_child(first.get_name());
}

function produce(input, format, workDir, cancellable) {
    const group = groupOf(input);
    if (group === 'pdf' && ['png', 'jpg'].includes(format))
        return pdfToImages(input, format, workDir, cancellable);
    if (group === 'image')
        return toImage(input, format, workDir, cancellable);
    if (['pdf', 'word', 'markdown'].includes(group))
        return toDocument(input, format, workDir, cancellable);
    return step(input, format, workDir, cancellable);
}

export async function convert(input, format, replace, cancellable) {
    const folder = input.get_parent();
    // Working next to the original makes the final move an instant rename.
    const workDir = folder.get_child(`.file-magic-${GLib.uuid_string_random()}`);
    workDir.make_directory(null);
    try {
        const output = await produce(input, format, workDir, cancellable);
        const isFolder = output.query_file_type(Gio.FileQueryInfoFlags.NONE, null) === Gio.FileType.DIRECTORY;
        const suffix = isFolder ? ' pages' : `.${format}`;
        let destination = folder.get_child(`${stemOf(input)}${suffix}`);
        for (let i = 1; destination.query_exists(null); i++)
            destination = folder.get_child(`${stemOf(input)} (${i})${suffix}`);
        output.move(destination, Gio.FileCopyFlags.NONE, null, null);
        // Trash rather than delete, so the previous version can be restored.
        if (replace)
            input.trash(null);
    } finally {
        // The folder only holds our own temporary files.
        await run(['rm', '-rf', workDir.get_path()]);
    }
}
