from contextlib import closing

import base64
import hashlib
from http.client import HTTPResponse
import importlib.util
from io import BytesIO
import json
from pathlib import Path
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import monotonic
from types import SimpleNamespace

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('preview_canvas', Path('outputs/preview-canvas.py').resolve())
backend = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backend)
ffmpeg = backend.find_ffmpeg()
error = (500, 'fixture conversion failed')


def fixture_converter(command, timeout, directory, capture=False):
    # Managed test runners may already be sandboxed and cannot nest sandbox-exec.
    assert command[0] in (ffmpeg, '/usr/bin/sips')
    return subprocess.run(command, cwd=directory, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE if capture else subprocess.DEVNULL,
                          stderr=subprocess.PIPE, timeout=timeout)


backend.converter_process = fixture_converter


def png(path, width, height, pixels, fmt='rgba'):
    raw = path.with_suffix('.fixture-raw')
    raw.write_bytes(pixels)
    backend.repaint_png(ffmpeg, raw, path, width, height, fmt, error)
    return path


def as_data(path, mime='image/png'):
    return {'dataUrl': f'data:{mime};base64,' + base64.b64encode(path.read_bytes()).decode('ascii')}


def decode(path, fmt='rgba', channels=4):
    mime, width, height, _ = backend.generation_bitmap(path)
    raw = path.with_suffix('.fixture-decoded')
    backend.repaint_raw_output(backend.repaint_image_input(ffmpeg, path, mime), raw, fmt, width, height, channels, error)
    return raw.read_bytes(), width, height


class MemoryConnection:
    def __init__(self, data):
        self.input = BytesIO(data)

    def makefile(self, *args):
        return self.input

    def settimeout(self, timeout):
        pass


host = '127.0.0.1:12345'
origin = f'http://{host}'


def http(data, request_origin=origin, endpoint='/repaint', request_host=host):
    body = json.dumps(data).encode()
    request = (f'POST {endpoint} HTTP/1.1\r\nHost: {request_host}\r\nOrigin: {request_origin}\r\n'
               f'Content-Type: application/json\r\nContent-Length: {len(body)}\r\n\r\n').encode()
    handler = backend.Preview.__new__(backend.Preview)
    handler.server = SimpleNamespace(server_port=12345)
    handler.connection = MemoryConnection(request + body)
    handler.rfile = handler.connection.input
    handler.wfile = BytesIO()
    handler.handle_one_request()
    with closing(HTTPResponse(MemoryConnection(handler.wfile.getvalue()))) as response:
        response.begin()
        return response.status, response.getheader('Content-Type'), response.read()


removal_prompt = '移除袖子里面的白色内搭'
edit_prompt = '把袖子改成红色'
for word in ('移除', '去掉', '去除', '除去', '删掉', '删除', '拿掉', '去下', '脱掉', '不要', '取消', '抹掉', '擦掉'):
    assert backend.repaint_is_removal(f'{word}袖子')
for prompt in ('REMOVE the sleeve', 'Delete it', 'eRaSe the dot', 'without the sleeve', 'GET  RID of it', '请REMOVE袖子'):
    assert backend.repaint_is_removal(prompt)
for prompt in (edit_prompt, 'Make the sleeve red', 'Use a stain remover', 'Restore an undeleted item', ''):
    assert not backend.repaint_is_removal(prompt)
print('Chinese and English removal intent and ordinary edits passed', flush=True)

for width, height, expected in ((80, 1500, 3), (400, 500, 6), (1250, 1000, 15), (1800, 2500, 24)):
    assert backend.repaint_feather_radius((10, 20, width, height)) == expected
print('Feather radius uses the crop short side and clamps to 3–24px', flush=True)


def source_selection(weights, width, height, mask_width, mask_height):
    return bytes(weights[((2*y+1)*mask_height//(2*height))*mask_width + (2*x+1)*mask_width//(2*width)]
                 for y in range(height) for x in range(width))


def pixels_within_radius(selection, width, height, radius):
    nearby = bytearray(width * height)
    for y in range(height):
        for x in range(width):
            if not selection[y*width + x]:
                continue
            for layer_y in range(max(0, y-radius), min(height, y+radius+1)):
                for layer_x in range(max(0, x-radius), min(width, x+radius+1)):
                    if (layer_x-x)**2 + (layer_y-y)**2 <= radius**2:
                        nearby[layer_y*width + layer_x] = 1
    return nearby


with TemporaryDirectory(prefix='verify-repaint-') as temp:
    path = Path(temp)
    backend.CACHE = path
    calls = []
    replacement = bytes((220, 40, 160, 67))
    model_pixel = replacement

    def mock(directory, prompt, width, height, references, background=None):
        paths = [Path(p) for p in references]
        layer = '保留图中现有主体的位置' in prompt
        removal = not layer and prompt.endswith(removal_prompt)
        opaque_context = not layer and background == 'opaque'
        assert ('灰色区域为待补画的选区' in prompt) == opaque_context
        assert ('挖去选区后的透明裁片' in prompt) != opaque_context
        cutout, mask = paths[-2:]
        hole, cutout_w, cutout_h = decode(cutout)
        selection, mask_w, mask_h = decode(mask, 'gray', 1)
        assert (cutout_w, cutout_h) == (mask_w, mask_h) == (width, height)
        assert '重绘要求：' in prompt
        assert any(selection)
        if removal:
            assert [p.name for p in paths] == ['cutout.png', 'selection.png']
            assert '不要把它画回来' in prompt and '原图裁片' not in prompt
            assert '保留图中现有主体' not in prompt
            assert set(selection) == {0, 255}
            assert any(hole[3::4])
        else:
            assert [p.name for p in paths] == ['context.png', 'cutout.png', 'selection.png']
            original, context_w, context_h = decode(paths[0])
            assert (context_w, context_h) == (width, height)
            if not layer:
                assert '保留图中现有主体的位置' not in prompt
                assert '可以改变、替换或去掉选区内的物体' in prompt
        fill = b'\x80\x80\x80\xff' if opaque_context else b'\0'*4
        for index, weight in enumerate(selection):
            left, right = 4*index, 4*index+4
            if weight:
                assert hole[left:right] == fill
            elif not removal:
                assert hole[left:right] == original[left:right]
        calls.append((width, height, background))
        return png(directory/'generated.png', width, height, model_pixel * width * height)
    backend.request_model_image = mock

    width, height = 97, 121
    original = bytes((i * 37 + i//7) % 256 for i in range(width * height * 4))
    source_path = png(path/'source.png', width, height, original)
    source_hash = hashlib.sha256(source_path.read_bytes()).hexdigest()
    mask_width, mask_height = 29, 36
    weights = bytearray(mask_width * mask_height)
    weights[0], weights[4], weights[mask_width + 2] = 255, 127, 255
    weights[mask_width * 9 + 7] = 255
    mask_path = png(path/'mask.png', mask_width, mask_height, weights, 'gray')
    request = {'prompt': '测试', 'source': as_data(source_path), 'mask': as_data(mask_path)}

    layer_request = {**request, 'prompt': removal_prompt, 'layerRepaint': {'keyColor': '#fc01b4'}}
    status, mime, body = http(layer_request)
    assert status == 200 and mime == 'image/png', (status, body[:120])
    assert hashlib.sha256(source_path.read_bytes()).hexdigest() == source_hash
    result = path/'result.png'
    result.write_bytes(body)
    output, w, h = decode(result)
    assert (width, height) == (w, h)
    assert calls[-1][0] < width and calls[-1][1] < height
    assert calls[-1][2] == 'opaque'
    counts = [0, 0, 0]
    selection = source_selection(weights, width, height, mask_width, mask_height)
    for pixel, value in enumerate(selection):
        index = pixel * 4
        source_pixel = original[index:index+4]
        if value == 0:
            assert output[index:index+4] == source_pixel
            counts[0] += 1
        elif value == 255:
            assert output[index:index+4] == replacement
            counts[1] += 1
        else:
            p, q = source_pixel[3]*(255-value), replacement[3]*value
            a = p+q
            expect = bytes([(old*p+new*q+a//2)//a for old, new in zip(source_pixel[:3], replacement[:3])] + [(a+127)//255])
            assert output[index:index+4] == expect
            counts[2] += 1
    assert all(counts)
    print('Layer repaint retains three references, opaque output and exact RGBA compositing:', counts, flush=True)

    nearby = pixels_within_radius(selection, width, height, 6)
    for prompt in (edit_prompt, removal_prompt):
        status, mime, body = http({**request, 'prompt': prompt})
        assert status == 200 and mime == 'image/png', (status, body[:120])
        result.write_bytes(body)
        output, w, h = decode(result)
        assert (w, h) == (width, height)
        feathered = 0
        for pixel, value in enumerate(selection):
            index = pixel * 4
            actual = output[index:index+4]
            source_pixel = original[index:index+4]
            if not nearby[pixel]:
                assert actual == source_pixel
            elif value == 255:
                assert actual == replacement
            elif not value and actual != source_pixel and actual != replacement:
                feathered += 1
        assert feathered
    assert calls[-1] == calls[-2]
    assert hashlib.sha256(source_path.read_bytes()).hexdigest() == source_hash
    print('Removal uses two references, ordinary edits use three, and both retain the same crop geometry', flush=True)
    print('Original-resolution feather modifies the nearby boundary and preserves exact RGBA beyond 2r', flush=True)

    alpha_raw, alpha_patch = path/'alpha.raw', path/'alpha-patch.raw'
    # Alpha one below full opacity has a non-255 low byte even in 16-bit RGBA.
    for fmt, maximum in (('<4B', 255), ('<4H', 65535)):
        rgba = struct.Struct(fmt)
        translucent = rgba.pack(0, 0, 0, maximum-1)
        opaque = rgba.pack(0, 0, 0, maximum)
        alpha_raw.write_bytes(translucent + opaque + translucent)
        crop = (1, 0, 2, 1)
        assert backend.repaint_context_is_opaque(alpha_raw, 3, rgba.size, crop, b'\0\0\x01')
        assert not backend.repaint_context_is_opaque(alpha_raw, 3, rgba.size, crop, b'\0\0\0')
        alpha_patch.write_bytes(rgba.pack(maximum, 0, 0, 0) * 2)
        backend.repaint_composite(alpha_raw, alpha_patch, crop, 3, rgba.size, b'\0\xff\x7f', 3,
                                  range(3), range(1), match_context=False, preserve_alpha=True)
        assert list(rgba.iter_unpack(alpha_raw.read_bytes())) == [
            (0, 0, 0, maximum-1), (maximum, 0, 0, maximum), (maximum*127//255, 0, 0, maximum-1),
        ]

    size = 96
    alpha_mask = bytearray(size * size)
    for y in range(40, 56):
        alpha_mask[y*size+40:y*size+56] = b'\xff' * 16
    alpha_mask_data = as_data(png(path/'alpha-mask.png', size, size, alpha_mask, 'gray'))
    center = (48*size + 48)*4
    edge = (48*size + 36)*4
    transparent_context = (30*size + 30)*4
    model_pixel = bytes((220, 40, 160, 0))
    for name, alpha_changes, expected_background in (
        ('opaque', {}, 'opaque'),
        ('opaque-context', {0: 0, center: 73, edge: 91}, 'opaque'),
        ('transparent-context', {transparent_context: 0}, None),
    ):
        source_pixels = bytearray(b'\xff' * (size * size * 4))
        for offset, alpha in alpha_changes.items():
            source_pixels[offset+3] = alpha
        alpha_source_data = as_data(png(path/f'{name}.png', size, size, source_pixels))
        for prompt in (removal_prompt, edit_prompt):
            status, mime, body = http({'prompt': prompt, 'source': alpha_source_data, 'mask': alpha_mask_data})
            assert status == 200 and mime == 'image/png', (name, prompt, status, body[:120])
            assert calls[-1][2] == expected_background, (name, prompt, calls[-1])
            alpha_result = path/'alpha-result.png'
            alpha_result.write_bytes(body)
            output, _, _ = decode(alpha_result)
            assert output[center:center+3] == model_pixel[:3]
            if expected_background == 'opaque':
                assert output[3::4] == source_pixels[3::4]
                assert model_pixel[1] < output[edge+1] < source_pixels[edge+1], (name, prompt, output[edge+1])
            else:
                assert output[center+3] == output[transparent_context+3] == 0
    model_pixel = replacement
    print('Removal and ordinary edits preserve source alpha with opaque context and allow transparency otherwise', flush=True)

    feather_path = path/'feather-profile'
    feather_path.mkdir()
    size, radius = 65, 12
    stroke = bytearray(size * size)
    for y in range(16, 49):
        stroke[y*size+16:y*size+33] = b'\xff' * 17
    columns, rows, bounds = backend.repaint_mask_coordinates(stroke, size, size, size, size)
    feather_mask = backend.repaint_feather_mask(
        ffmpeg, feather_path, stroke, size, (size, size), columns, rows, bounds, radius)
    profile = feather_mask[32*size+32:33*size]
    assert profile[0] == 255 and 0 < profile[radius+1] < profile[radius] < 255
    assert all(first >= second for first, second in zip(profile, profile[1:]))
    assert not any(profile[2*radius+1:])
    print('Feather weights decrease smoothly through a 12px expansion and fade', flush=True)

    assert http(request, 'https://example.invalid')[0] == 403
    assert http(request, request_host='example.invalid')[0] == 403
    assert http(request, endpoint='/repaint?invalid=1')[0] == 400
    assert http({**request, 'mask': as_data(png(path/'empty.png', 29, 36, bytes(29*36), 'gray'))})[0] == 400
    assert http({**request, 'mask': as_data(png(path/'wrong.png', 16, 12, bytes([255])*192, 'gray'))})[0] == 422
    assert http({**request, 'source': {'dataUrl': 'data:image/svg+xml;base64,AAAA'}})[0] == 415
    assert http({**request, 'source': {'dataUrl': 'data:image/png;base64,a?!b'}})[0] == 400
    assert len(calls) == 9
    assert backend.GENERATION_SLOT.acquire(blocking=False)
    try:
        assert http(request)[0] == 429
    finally:
        backend.GENERATION_SLOT.release()
    print('HTTP host/origin, format, malformed payload, empty mask, mismatch and slot passed', flush=True)

    def fails(*args):
        raise backend.MediaError(502, 'Mock model error')
    backend.request_model_image = fails
    code, mime, body = http(request)
    assert code == 502 and mime.startswith('application/json') and json.loads(body) == {'error': 'Mock model error'}
    print('Provider error stays an error, with no generated PNG', flush=True)
    backend.request_model_image = mock

    def noisy_mock(directory, prompt, width, height, references):
        noise = bytes(
            component for i in range(width * height)
            for component in (100 + i % 7, 105 + i % 7, 110 + i % 7, 255)
        )
        return png(directory/'generated.png', width, height, noise)
    backend.request_model_image = noisy_mock
    denoise_mask = bytearray(mask_width * mask_height)
    for j in range(3, 10):
        denoise_mask[j*mask_width+3:j*mask_width+10] = b'\xff' * 7
    mask_data = as_data(png(path/'denoise-mask.png', mask_width, mask_height, denoise_mask, 'gray'))
    denoise_request = {**request, 'mask': mask_data}
    denoise_selection = source_selection(denoise_mask, width, height, mask_width, mask_height)
    nearby = pixels_within_radius(denoise_selection, width, height, 6)
    assert http({**denoise_request, 'processing': {'denoise': 'yes'}})[0] == 400
    denoise_outputs = []
    for denoise in (False, True):
        status, mime, body = http({**denoise_request, 'processing': {'denoise': denoise}})
        assert status == 200, (status, body[:300])
        result = path/f'denoise-{denoise}.png'
        result.write_bytes(body)
        pixels, _, _ = decode(result)
        denoise_outputs.append(pixels)
        for pixel, can_change in enumerate(nearby):
            if not can_change:
                index = pixel * 4
                assert pixels[index:index+4] == original[index:index+4]
    assert denoise_outputs[0] != denoise_outputs[1]
    print('Denoise changes generated selection only, preserving exact original RGBA outside', flush=True)
    backend.request_model_image = mock

    for (width, height, fmt, channels) in ((1, 197, 'rgba', 4), (197, 1, 'rgba', 4), (9, 17, 'rgba64le', 8)):
        pixel = bytes([16, 67, 128, 0]) if fmt == 'rgba' else struct.pack('<4H', 1931, 60852, 5666, 61)
        original = pixel * width * height
        source = png(path/'extra-source.png', width, height, original, fmt)
        weights = bytearray(width * height)
        weights[-1] = 255
        mask = png(path/'extra-mask.png', width, height, weights, 'gray')
        status, mime, body = http({'prompt': '测试', 'source': as_data(source), 'mask': as_data(mask)})
        assert status == 200, (width, height, status, body[:120])
        result = path/'extra-result.png'
        result.write_bytes(body)
        output, w, h = decode(result, fmt, channels)
        assert (w, h) == (width, height)
        for y in range(height):
            for x in range(width):
                if (x-width+1)**2 + (y-height+1)**2 > 6**2:
                    index = (y*width+x)*channels
                    assert output[index:index+channels] == original[index:index+channels]
        assert output[-channels:] != original[-channels:]
    print('1px-wide, 1px-high, and RGBA16 images preserve unchanged pixels', flush=True)

    portrait = path/'portrait.jpeg'
    raster = path/'portrait.raw'
    raster.write_bytes(bytes([255, 0, 0, 255])*32*24)
    jpeg_input = backend.repaint_raw_input(ffmpeg, raster, 32, 24, 'rgba')
    backend.repaint_ffmpeg([*jpeg_input, '-frames:v', '1', '-c:v', 'mjpeg', '-f', 'image2', '-update', '1', str(portrait)], path, portrait, error)
    original_jpeg = portrait.read_bytes()
    exif = (b'Exif\0\0II' + struct.pack('<HIH', 42, 8, 1) + struct.pack('<HHIHHI', 0x0112, 3, 1, 6, 0, 0))
    portrait.write_bytes(original_jpeg[:2] + b'\xff\xe1' + struct.pack('>H', len(exif)+2) + exif + original_jpeg[2:])
    assert backend.generation_bitmap(portrait)[:3] == ('jpeg', 32, 24)
    weights = bytearray(24*32)
    weights[-1] = 255
    mask = png(path/'portrait-mask.png', 24, 32, weights, 'gray')
    status, mime, body = http({'prompt': '测试', 'source': as_data(portrait, 'image/jpg'), 'mask': as_data(mask)})
    assert status == 200, (status, body[:120])
    result = path/'portrait-result.png'
    result.write_bytes(body)
    output, w, h = decode(result)
    assert (w, h) == (24, 32) and output[-4:] == replacement[:3] + b'\xff'
    assert calls[-1][2] == 'opaque'
    print('Browser-aligned EXIF JPEG orientation passed', flush=True)

    if '--large' in sys.argv:
        start = monotonic()
        width, height = 4600, 7000
        pixel = b'\x34\x57\x1a\x9f'
        source = png(path/'large-source.png', width, height, pixel * width * height)
        mask_width, mask_height = 673, 1024
        weights = bytearray(mask_width * mask_height)
        weights[(mask_height - 2) * mask_width + mask_width - 2] = 255
        mask = png(path/'large-mask.png', mask_width, mask_height, weights, 'gray')
        status, mime, body = http({'prompt': '测试', 'source': as_data(source), 'mask': as_data(mask)})
        assert status == 200, (status, body[:150])
        result = path/'large-result.png'
        result.write_bytes(body)
        output, w, h = decode(result)
        assert (w,h) == (width,height)
        assert output[:4] == pixel and output[-4:] == pixel
        _, _, bounds = backend.repaint_mask_coordinates(weights, mask_width, mask_height, width, height)
        left, top, right, bottom = bounds
        margin = 6
        nearby_left, nearby_right = max(0, left-margin), min(width, right+margin)
        for y in range(height):
            offset = y*width*4
            row = output[offset:offset+width*4]
            if y < top-margin or y >= bottom+margin:
                assert row == pixel * width
            else:
                assert row[:nearby_left*4] == pixel * nearby_left
                assert row[nearby_right*4:] == pixel * (width-nearby_right)
            if top <= y < bottom:
                assert row[left*4:right*4] == replacement * (right-left)
        print('4600x7000 PSD-style flattened PNG exact outside and dimensionally intact:', round(monotonic()-start, 1), 'seconds', flush=True)

    preview_request = {'source': request['source'], 'mask': request['mask']}
    before = len(calls)
    status, mime, body = http(preview_request, endpoint='/repaint/preview-mask')
    assert status == 200 and mime == 'image/png' and len(calls) == before, (status, body[:150])
    effective_path = path/'effective-preview.png'
    effective_path.write_bytes(body)
    effective, ew, eh = decode(effective_path, 'gray', 1)
    assert (ew, eh) == (97, 121) and any(0 < weight < 255 for weight in effective)
    auto = http(request)
    as_is = http({**request, 'mask': as_data(effective_path), 'maskMode': 'as-is'})
    assert auto[0] == as_is[0] == 200 and auto[2] == as_is[2], (auto[0], as_is[0], as_is[2][:150])
    assert len(calls) == before + 2
    result = path/'preview-check-result.png'
    result.write_bytes(as_is[2])
    output, _, _ = decode(result)
    original, _, _ = decode(source_path)
    for i, weight in enumerate(effective):
        if weight == 0:
            assert output[4*i:4*i+4] == original[4*i:4*i+4]

    exif_weights = bytearray(24*32)
    exif_weights[-5:] = bytes([25, 75, 125, 175, 225])
    soft = png(path/'exif-soft.png', 24, 32, exif_weights, 'gray')
    exif_job = {'source': as_data(portrait, 'image/jpeg'), 'mask': as_data(soft), 'maskMode': 'as-is'}
    assert http(exif_job, endpoint='/repaint/preview-mask')[0] == 200
    exif_preview = path/'exif-effective.png'
    exif_preview.write_bytes(http(exif_job, endpoint='/repaint/preview-mask')[2])
    assert decode(exif_preview, 'gray', 1) == (bytes(exif_weights), 24, 32)
    assert len(calls) == before + 2
    old_grid = png(path/'exif-old-grid.png', 32, 24, exif_weights, 'gray')
    assert http({**exif_job,'mask':as_data(old_grid)}, endpoint='/repaint/preview-mask')[0] == 422
    rgba_mask = png(path/'rgba-mask.png', 24, 32, bytes([50,50,50,255])*24*32)
    assert http({**exif_job,'mask':as_data(rgba_mask)}, endpoint='/repaint/preview-mask')[0] == 422
    assert http({**exif_job,'maskMode':'invalid'}, endpoint='/repaint/preview-mask')[0] == 400
    backend.GENERATION_SLOT.acquire()
    try:
        status, _, body = http(request)
        assert status == 429 and '已有图片正在生成' in json.loads(body)['error']
        assert http(preview_request, endpoint='/repaint/preview-mask')[0] == 200
    finally:
        backend.GENERATION_SLOT.release()
    print('通过：预览 0 次模型调用，自动羽化与原样实际贴回一致，EXIF 网格和保护区像素保持。', flush=True)
