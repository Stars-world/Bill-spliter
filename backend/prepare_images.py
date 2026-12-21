import subprocess
import time
from io import BytesIO
from typing import NamedTuple

from PIL import Image, ImageOps


class PreparedImage(NamedTuple):
    mime: str
    content: bytes
    info: dict


def fit_c(width, height):
    max_width, max_height = (1296, 1728) if width <= height else (1728, 1296)
    scale = min(max_width / width, max_height / height, 1)
    if scale == 1:
        return width, height
    return max(1, round(width * scale)), max(1, round(height * scale))


def white_background(image):
    rgba = image.convert('RGBA')
    background = Image.new('RGB', rgba.size, 'white')
    background.paste(rgba, mask=rgba.getchannel('A'))
    return background


def prepare_image(mime, content):
    started = time.perf_counter_ns()
    with Image.open(BytesIO(content), formats=('JPEG', 'PNG', 'WEBP')) as image:
        if image.width * image.height > 24_000_000 or getattr(image, 'is_animated', False):
            raise ValueError('不支持该图片尺寸或动画')
        if Image.MIME[image.format] != mime:
            raise ValueError('图片类型不一致')
        orientation = image.getexif().get(274, 1)
        original_size = image.size[::-1] if orientation in (5, 6, 7, 8) else image.size
        width, height = fit_c(*original_size)
        output = content
        output_mime = mime
        if (width, height) != original_size:
            if mime == 'image/jpeg' and orientation == 1:
                input_args = ['-f', 'image2pipe', '-c:v', 'mjpeg']
                pixels = content
            else:
                rgb = white_background(ImageOps.exif_transpose(image))
                input_args = ['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-video_size', f'{rgb.width}x{rgb.height}']
                pixels = rgb.tobytes()
            scale = f'scale={width}:{height}:flags=lanczos+accurate_rnd:in_range=full:out_range=full,setsar=1'
            command = [
                'ffmpeg', '-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'pipe',
                *input_args, '-noautorotate', '-i', 'pipe:0', '-map', '0:v:0', '-map_metadata', '-1',
                '-frames:v', '1', '-filter:v', scale, '-c:v', 'mjpeg', '-q:v', '2',
                '-pix_fmt', 'yuvj420p', '-f', 'image2pipe', 'pipe:1',
            ]
            try:
                output = subprocess.run(
                    command, input=pixels, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                    timeout=30, check=True, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
                ).stdout
            except (OSError, subprocess.SubprocessError) as error:
                raise ValueError('C 档压缩失败，请检查 FFmpeg') from error
            output_mime = 'image/jpeg'
            with Image.open(BytesIO(output), formats=('JPEG',)) as compressed:
                if compressed.size != (width, height):
                    raise ValueError('压缩结果尺寸不符')
                compressed.load()
        elif orientation != 1:
            buffer = BytesIO()
            white_background(ImageOps.exif_transpose(image)).save(buffer, format='PNG')
            output_mime, output = 'image/png', buffer.getvalue()
    info = {
        'original_size': list(original_size), 'sent_size': [width, height],
        'original_bytes': len(content), 'sent_bytes': len(output), 'sent_mime': output_mime,
        'prepare_ms': round((time.perf_counter_ns() - started) / 1e6, 4),
    }
    return PreparedImage(output_mime, output, info)
