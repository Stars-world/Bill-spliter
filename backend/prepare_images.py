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
    rgba = image if image.mode == 'RGBA' else image.convert('RGBA')
    background = Image.new('RGB', rgba.size, 'white')
    background.paste(rgba, mask=rgba)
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
            try:
                if orientation != 1:
                    ImageOps.exif_transpose(image, in_place=True)
                if image.has_transparency_data:
                    rgb = white_background(image)
                else:
                    rgb = image if image.mode == 'RGB' else image.convert('RGB')
                buffer = BytesIO()
                with rgb.resize((width, height), Image.Resampling.LANCZOS) as resized:
                    resized.info.clear()
                    resized.save(buffer, 'JPEG', quality=92, subsampling='4:2:0')
            except OSError as error:
                raise ValueError('C 档压缩失败') from error
            output_mime, output = 'image/jpeg', buffer.getvalue()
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
