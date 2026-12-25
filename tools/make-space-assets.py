#!/usr/bin/env python3
"""Build the maps of the home page's space scene (apps/web/public/space/v2/) from full-size sources.

Usage:
  python3 tools/make-space-assets.py FOLDER

FOLDER holds the sources:
  world.topo.200407.3x21600x10800.jpg, world.topo.bathy.200407.3x21600x10800.jpg
      the Earth by day, in July, without and with the sea-bed: NASA's Blue Marble Next Generation (Reto Stoeckli)
      https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/
  8k_earth_nightmap.jpg, 8k_earth_clouds.jpg
      Solar System Scope, based on NASA imagery (licence CC BY 4.0: credit "Solar System Scope")
      https://www.solarsystemscope.com/textures/
  lroc_color_poles_2k.tif, ldem_4_uint.tif
      the Moon's colour and heights: NASA's Scientific Visualization Studio, CGI Moon Kit
      https://svs.gsfc.nasa.gov/4720
  milkyway_2020_4k.exr
      NASA/Goddard Space Flight Center Scientific Visualization Studio, Deep Star Maps 2020.
      Gaia DR2: ESA/Gaia/DPAC
      https://svs.gsfc.nasa.gov/4851
  bsc5.dat.gz
      the Bright Star Catalogue, 5th Revised Ed. (Hoffleit and Warren, 1991)
      http://tdc-www.harvard.edu/catalogs/bsc5.html

Earth maps come in several sizes, so every screen downloads only the detail it can show (space-scene.ts picks them).
The stars and the Milky Way are the real ones, of the part of the sky the camera looks at (SKY below), drawn out flat.
Needs numpy, Pillow and OpenEXR.
"""
import gzip, os, sys
import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'apps/web/public/space/v2')

# name: (sources, mode, [(width, quality), ...])
EARTH = {
    'earth-day': (['world.topo.200407.3x21600x10800.jpg', 'world.topo.bathy.200407.3x21600x10800.jpg'], 'RGB', [(2048, 80), (4096, 74), (8192, 67)]),
    'earth-night': (['8k_earth_nightmap.jpg'], 'L', [(2048, 78), (4096, 76)]),
    'earth-clouds': (['8k_earth_clouds.jpg'], 'L', [(2048, 62), (4096, 58)]),
}
SEA_BED = 0.3  # how much of it shows through the sea
# The part of the sky behind the scene: its middle (right ascension and declination, degrees) near the heart of the Milky
# Way, turned so that the band leans; and how far the flat picture of it reaches, as in stars() in space-shader.ts.
SKY = {'ra': 267.0, 'dec': -25.0, 'roll': 60.0, 'half': (1.28, 0.8), 'size': (1024, 640)}
FAINTEST = 6.5  # magnitude: about what the eye can see


def save(im, name, quality):
    path = os.path.join(OUT, name)
    im.convert('RGB').save(path, 'WEBP', quality=quality, method=6)
    print(f'{path}: {os.path.getsize(path) / 1e3:.0f} kB')


def earth(folder):
    for name, (files, mode, sizes) in EARTH.items():
        srcs = [Image.open(os.path.join(folder, f)).convert('RGB').resize((8192, 4096), Image.LANCZOS) for f in files]
        src = (Image.blend(*srcs, SEA_BED) if len(srcs) > 1 else srcs[0]).convert(mode)
        for width, quality in sizes:
            save(src if src.width == width else src.resize((width, width // 2), Image.LANCZOS), f'{name}-{width // 1024}k.webp', quality)


def moon(folder, width=1024):
    """Upper half: how light the ground is; lower half: how high. Both with longitude 0, the middle of the near side, in the middle."""
    colour = Image.open(os.path.join(folder, 'lroc_color_poles_2k.tif')).convert('L').resize((width, width // 2), Image.LANCZOS)
    h = np.asarray(Image.open(os.path.join(folder, 'ldem_4_uint.tif'))).astype(np.float32)
    h = np.asarray(Image.fromarray(h).resize((width, width // 2), Image.LANCZOS))
    lo, hi = np.percentile(h, 0.05), np.percentile(h, 99.95)
    both = Image.new('L', (width, width))
    both.paste(colour, (0, 0))
    both.paste(Image.fromarray((np.clip((h - lo) / (hi - lo), 0, 1) * 255 + 0.5).astype(np.uint8)), (0, width // 2))
    save(both, 'moon.webp', 74)


def sky_axes():
    """Columns: right, up and back (towards the viewer) of the flat picture, in the sky's own axes."""
    a, d, r = np.radians([SKY['ra'], SKY['dec'], SKY['roll']])
    ahead = np.array([np.cos(d) * np.cos(a), np.cos(d) * np.sin(a), np.sin(d)])
    west = np.array([np.sin(a), -np.cos(a), 0.0])
    north = np.array([-np.sin(d) * np.cos(a), -np.sin(d) * np.sin(a), np.cos(d)])
    return np.stack([west * np.cos(r) + north * np.sin(r), north * np.cos(r) - west * np.sin(r), -ahead], 1)


def milky_way(folder):
    import OpenEXR
    channels = OpenEXR.File(os.path.join(folder, 'milkyway_2020_4k.exr')).channels()
    src = np.asarray(channels[next(iter(channels))].pixels, dtype=np.float64)
    # its grain (single far stars) evened out, most where it is dark
    def even(k):
        b = np.pad(src, ((k // 2,) * 2, (k // 2,) * 2, (0, 0)), mode='wrap')
        c = np.pad(b, ((1, 0), (1, 0), (0, 0))).cumsum(0).cumsum(1)
        return (c[k:, k:] - c[:-k, k:] - c[k:, :-k] + c[:-k, :-k]) / k ** 2
    sharp, soft = even(3), even(13)
    k = np.clip((soft.mean(-1, keepdims=True) - 0.02) / 0.05, 0, 1)
    src = soft + (sharp - soft) * k
    (w, h), (hx, hy) = SKY['size'], SKY['half']
    x, y = np.meshgrid(((np.arange(w) + 0.5) / w * 2 - 1) * hx, (1 - (np.arange(h) + 0.5) / h * 2) * hy)
    v = np.stack([x, y, -np.ones_like(x)], -1)
    v = v / np.linalg.norm(v, axis=-1, keepdims=True) @ sky_axes().T
    # right ascension 0 in the middle, growing to the left
    px = (0.5 - np.arctan2(v[..., 1], v[..., 0]) / (2 * np.pi)) % 1 * src.shape[1] - 0.5
    py = (0.5 - np.arcsin(np.clip(v[..., 2], -1, 1)) / np.pi) * src.shape[0] - 0.5
    x0, y0 = np.floor(px).astype(int), np.clip(np.floor(py).astype(int), 0, src.shape[0] - 2)
    fx, fy, n = (px - x0)[..., None], (py - y0)[..., None], src.shape[1]
    flat = (src[y0, x0 % n] * (1 - fx) + src[y0, (x0 + 1) % n] * fx) * (1 - fy) + (src[y0 + 1, x0 % n] * (1 - fx) + src[y0 + 1, (x0 + 1) % n] * fx) * fy
    # the even glow of the whole sky taken off, so that the space around the band is black
    flat = np.clip(flat - 0.012, 0, None) / 0.55
    save(Image.fromarray((np.clip(flat, 0, 1) ** (1 / 2.2) * 255 + 0.5).astype(np.uint8)), 'milky-way.webp', 66)


def stars(folder):
    """Four bytes for each star, brightest first: place in the flat picture (12 bits each way), brightness, colour (4 bits each)."""
    found = []
    axes, (hx, hy) = sky_axes(), SKY['half']
    for line in gzip.open(os.path.join(folder, 'bsc5.dat.gz'), 'rt', encoding='latin-1'):
        try:
            ra = (int(line[75:77]) + int(line[77:79]) / 60 + float(line[79:83]) / 3600) * 15
            dec = (int(line[84:86]) + int(line[86:88]) / 60 + int(line[88:90]) / 3600) * (-1 if line[83] == '-' else 1)
            magnitude = float(line[102:107])
        except ValueError:
            continue  # a handful of entries are not stars
        colour = float(line[109:114]) if line[109:114].strip() else 0.5  # B-V: -0.3 blue … 2 red
        a, d = np.radians([ra, dec])
        x, y, z = np.array([np.cos(d) * np.cos(a), np.cos(d) * np.sin(a), np.sin(d)]) @ axes
        if z > -0.2 or magnitude > FAINTEST or abs(x / z) >= hx or abs(y / z) >= hy:
            continue
        found.append((magnitude, (x / -z / hx + 1) / 2, (y / -z / hy + 1) / 2, colour))
    found.sort()
    data = bytearray()
    for magnitude, x, y, colour in found:
        bright = round(np.clip((FAINTEST + 0.5 - magnitude) / 8, 0, 1) * 15)
        tint = round(np.clip((colour + 0.3) / 2.1, 0, 1) * 15)
        data += (int(x * 4095.99) << 20 | int(y * 4095.99) << 8 | bright << 4 | tint).to_bytes(4, 'big')
    path = os.path.join(OUT, 'stars.bin')
    with open(path, 'wb') as f:
        f.write(data)
    print(f'{path}: {len(found)} stars, {len(data) / 1e3:.1f} kB; the brightest: {found[:3]}')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    os.makedirs(OUT, exist_ok=True)
    for part in (stars, moon, milky_way, earth):
        part(sys.argv[1])
