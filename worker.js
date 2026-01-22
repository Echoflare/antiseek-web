importScripts("https://cdn.jsdelivr.net/pyodide/v0.25.0/full/pyodide.js");

let pyodide = null;
let pythonScript = `
import io
import os
import numpy as np
import hashlib
import random
from PIL import Image, PngImagePlugin, ImageDraw
import piexif
import piexif.helper
import pillow_heif

pillow_heif.register_heif_opener()

def get_random_seed():
    return int(np.random.randint(0, 4294967295, dtype=np.uint32))

def mix_seed(seed, salt):
    if not salt:
        return seed
    payload = f"{seed}{salt}"
    h = hashlib.sha256(payload.encode('utf-8')).hexdigest()
    return int(h[:8], 16)

def get_image_hash(image):
    return hashlib.md5(image.tobytes()).hexdigest()

def process_image(image, seed):
    img_array = np.array(image)
    rng = np.random.default_rng(seed)
    noise = rng.integers(0, 256, img_array.shape, dtype=np.uint8)
    processed_array = np.bitwise_xor(img_array, noise)
    return Image.fromarray(processed_array)

def generate_fake_image(width, height):
    bg_color = (random.randint(0, 255), random.randint(0, 255), random.randint(0, 255))
    img = Image.new('RGB', (width, height), bg_color)
    draw = ImageDraw.Draw(img, 'RGBA')
    for _ in range(random.randint(20, 50)):
        shape_type = random.choice(['rect', 'ellipse', 'polygon'])
        color = (random.randint(0, 255), random.randint(0, 255), random.randint(0, 255), random.randint(100, 255))
        if shape_type == 'rect':
            x1, y1 = random.randint(0, width), random.randint(0, height)
            x2, y2 = random.randint(0, width), random.randint(0, height)
            draw.rectangle([min(x1,x2), min(y1,y2), max(x1,x2), max(y1,y2)], fill=color)
        elif shape_type == 'ellipse':
            x1, y1 = random.randint(0, width), random.randint(0, height)
            x2, y2 = random.randint(0, width), random.randint(0, height)
            draw.ellipse([min(x1,x2), min(y1,y2), max(x1,x2), max(y1,y2)], fill=color)
        elif shape_type == 'polygon':
            points = [(random.randint(0, width), random.randint(0, height)) for _ in range(random.randint(3, 6))]
            draw.polygon(points, fill=color)
    return img

def get_pil_format(ext):
    if not ext.startswith('.'): ext = '.' + ext
    ext = ext.lower()
    return Image.registered_extensions().get(ext, 'PNG')

def get_supported_extensions():
    if not Image.ID: Image.init()
    return [ext.lower() for ext, fmt in Image.registered_extensions().items() if fmt in Image.OPEN]

def get_geninfo_from_image(image):
    if 'parameters' in (image.info or {}): return image.info['parameters']
    if 'exif' in (image.info or {}):
        try:
            exif_dict = piexif.load(image.info['exif'])
            if piexif.ExifIFD.UserComment in exif_dict.get('Exif', {}):
                return piexif.helper.UserComment.load(exif_dict['Exif'][piexif.ExifIFD.UserComment])
        except: pass
    return image.info.get('comment', None)

def get_exif_bytes(info_dict):
    geninfo = info_dict.get("parameters", "")
    if not geninfo: return None
    try:
        return piexif.dump({"Exif": {piexif.ExifIFD.UserComment: piexif.helper.UserComment.dump(geninfo, encoding="unicode")}})
    except: return None

def process_memory(file_bytes, filename, salt, key_name, out_format_arg, quality, lossless_arg):
    try:
        input_io = io.BytesIO(bytes(file_bytes))
        try:
            image = Image.open(input_io)
            image.load()
        except Exception:
            return None, "InvalidImage", filename

        pnginfo = image.info or {}
        name_root, original_ext = os.path.splitext(filename)
        mode = ""
        result_img = None
        final_info = {}
        target_lossless = False
        
        if 'e_info' in pnginfo:
            if key_name in pnginfo:
                try:
                    seed = int(pnginfo[key_name])
                    eff_seed = mix_seed(seed, salt)
                    decrypted_img = process_image(image, eff_seed)
                    if get_image_hash(decrypted_img) == pnginfo['e_info']:
                        result_img = decrypted_img
                        mode = "Decrypted"
                        for key, value in pnginfo.items():
                            if key not in [key_name, 'e_info', 'as_fmt', 'as_q', 'as_l']:
                                final_info[key] = str(value)
                        if out_format_arg == 'source':
                            target_ext = pnginfo.get('as_fmt', 'png')
                            target_lossless = pnginfo.get('as_l', 'False') == 'True'
                        else:
                            target_ext = out_format_arg
                            target_lossless = lossless_arg
                    else:
                        result_img = generate_fake_image(image.width, image.height)
                        mode = "Fake(HashMismatch)"
                        target_ext = 'png'
                except:
                    result_img = generate_fake_image(image.width, image.height)
                    mode = "Fake(Error)"
                    target_ext = 'png'
            else:
                result_img = generate_fake_image(image.width, image.height)
                mode = "Fake(KeyMissing)"
                target_ext = 'png'
        else:
            orig_hash = get_image_hash(image)
            seed = get_random_seed()
            eff_seed = mix_seed(seed, salt)
            result_img = process_image(image, eff_seed)
            mode = "Encrypted"
            geninfo = get_geninfo_from_image(image)
            for key, value in pnginfo.items():
                if key not in ['exif', 'parameters', 'comment']:
                    final_info[key] = str(value)
            if geninfo: final_info['parameters'] = geninfo
            final_info[key_name] = str(seed)
            final_info['e_info'] = orig_hash
            
            if out_format_arg == 'source':
                saved_fmt_record = original_ext.lstrip('.').lower() or 'png'
            else:
                saved_fmt_record = out_format_arg
            
            final_info['as_fmt'] = saved_fmt_record
            final_info['as_q'] = str(quality)
            final_info['as_l'] = str(lossless_arg)
            target_ext = 'png'

        if not target_ext.startswith('.'): target_ext = '.' + target_ext
        pil_format = get_pil_format(target_ext)
        save_kwargs = {}
        geninfo = final_info.get("parameters", "")

        if pil_format == 'PNG':
            info = PngImagePlugin.PngInfo()
            for k, v in final_info.items(): info.add_text(k, str(v))
            save_kwargs['pnginfo'] = info
        elif pil_format in ['JPEG', 'WEBP', 'AVIF', 'HEIF']:
            if pil_format == 'JPEG' and result_img.mode in ('RGBA', 'LA'):
                result_img = result_img.convert('RGB')
            if pil_format == 'WEBP':
                save_kwargs['lossless'] = target_lossless
            save_kwargs['quality'] = quality
            if geninfo:
                exif_bytes = get_exif_bytes(final_info)
                if exif_bytes: save_kwargs['exif'] = exif_bytes
        elif pil_format == 'GIF':
            if geninfo: save_kwargs['comment'] = geninfo
        else:
            save_kwargs['quality'] = quality

        output_io = io.BytesIO()
        result_img.save(output_io, format=pil_format, **save_kwargs)
        
        if pil_format == 'JPEG' and 'exif' in save_kwargs:
            try: piexif.insert(save_kwargs['exif'], output_io)
            except: pass
            
        return output_io.getvalue(), mode, name_root + target_ext
    except Exception as e:
        return None, f"Error: {str(e)}", filename
`;

async function loadPyodideAndPackages() {
    postMessage({ type: 'status', data: { message: '正在加载 Pyodide...' } });
    pyodide = await loadPyodide();
    postMessage({ type: 'status', data: { message: '正在安装 Numpy/Pillow...' } });
    await pyodide.loadPackage(["numpy", "Pillow", "micropip"]);
    postMessage({ type: 'status', data: { message: '正在安装 Piexif/Pillow-Heif...' } });
    await pyodide.runPythonAsync("import micropip\nawait micropip.install(['piexif', 'pillow-heif'])");
    postMessage({ type: 'status', data: { message: '正在编译处理脚本...' } });
    await pyodide.runPythonAsync(pythonScript);
    
    let extensions = [];
    try {
        const getExts = pyodide.globals.get('get_supported_extensions');
        const extList = getExts();
        extensions = extList.toJs();
        extList.destroy();
    } catch(e) {}

    postMessage({ type: 'ready', data: { extensions: extensions } });
}

loadPyodideAndPackages();

self.onmessage = async (e) => {
    const { type, data } = e.data;
    if (type === 'process') {
        if (!pyodide) return;
        const { fileData, filename, settings } = data;
        
        try {
            const start = performance.now();
            const processFunc = pyodide.globals.get('process_memory');
            
            const result = processFunc(
                fileData,
                filename,
                settings.salt,
                settings.keyName,
                settings.format,
                settings.quality,
                settings.lossless
            );
            
            const pyBytes = result.toJs()[0];
            const mode = result.toJs()[1];
            const outFilename = result.toJs()[2];
            
            if (pyBytes === null) {
                postMessage({ type: 'error', data: { message: mode, filename: outFilename } });
                result.destroy();
                return;
            }

            const jsBytes = new Uint8Array(pyBytes);
            const blob = new Blob([jsBytes], { type: "image/octet-stream" });
            
            result.destroy();
            
            postMessage({
                type: 'result',
                data: {
                    filename: outFilename,
                    mode: mode,
                    blob: blob,
                    duration: Math.round(performance.now() - start)
                }
            });
        } catch (err) {
            postMessage({ type: 'error', data: { message: err.toString(), filename: filename } });
        }
    }
};