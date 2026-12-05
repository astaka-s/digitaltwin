#!/usr/bin/env python3
"""
Fetch real terrain and satellite imagery for the site and resample both into
the twin's local metre grid (see src/scene/core/geo.ts). Writes public/site/:

  dem.bin      Int16 little-endian heights in decimetres above sea level,
               row-major, rows north → south (z ascending), cols west → east
  imagery.jpg  satellite image covering the same bounds (north at the top)
  veg.png      8-bit vegetation density from the imagery (255 = dense canopy)
  site.json    bounds, grid sizes and attribution

Sources (both free, attribution in site.json and the app):
  Elevation  AWS Terrain Tiles (Terrarium), SRTM/Copernicus-derived, ~10 m tiles
  Imagery    Esri World Imagery

Usage: python3 scripts/build-site.py   (needs Pillow + numpy; ~350 tile requests)
"""
import io
import json
import math
import os
import sys
import time
import urllib.request
import concurrent.futures as cf

import numpy as np
from PIL import Image

# Must match SITE_ORIGIN in src/scene/core/geo.ts.
ORIGIN_LAT = -3.625036734333362
ORIGIN_LON = 115.62458426775531
# Scene bounds (metres east/south of the origin).
MIN_X, MAX_X = -2400.0, 4400.0
MIN_Z, MAX_Z = -1900.0, 15200.0
DEM_CELL = 10.0  # m
IMG_ZOOM = 16  # ≈ 2.4 m/px here
DEM_ZOOM = 14

M_LAT = 111132.92 - 559.82 * math.cos(2 * math.radians(ORIGIN_LAT))
M_LON = 111412.84 * math.cos(math.radians(ORIGIN_LAT))

OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'site')
CACHE = os.path.join(os.path.dirname(__file__), '..', '.site-cache')
os.makedirs(OUT, exist_ok=True)
os.makedirs(CACHE, exist_ok=True)


def scene_to_latlon(x, z):
    return ORIGIN_LAT - z / M_LAT, ORIGIN_LON + x / M_LON


def merc(lat, lon, zoom):
    """Fractional global pixel coordinates in Web Mercator at `zoom` (256 px tiles)."""
    n = 256 * 2**zoom
    px = (lon + 180.0) / 360.0 * n
    py = (1.0 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2.0 * n
    return px, py


def fetch(url, key):
    path = os.path.join(CACHE, key)
    if os.path.exists(path):
        with open(path, 'rb') as f:
            return f.read()
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'digital-twin-site-builder/1.0'})
            data = urllib.request.urlopen(req, timeout=40).read()
            with open(path, 'wb') as f:
                f.write(data)
            return data
        except Exception as e:  # noqa: BLE001
            if attempt == 3:
                raise
            time.sleep(1.5 * (attempt + 1))


def mosaic(url_tpl, zoom, prefix, mode):
    """Fetch every tile covering the bounds; return (array, origin_px, origin_py)."""
    lat_n, lon_w = scene_to_latlon(MIN_X, MIN_Z)
    lat_s, lon_e = scene_to_latlon(MAX_X, MAX_Z)
    x0, y0 = merc(lat_n, lon_w, zoom)
    x1, y1 = merc(lat_s, lon_e, zoom)
    tx = range(int(x0 // 256), int(x1 // 256) + 1)
    ty = range(int(y0 // 256), int(y1 // 256) + 1)
    chans = 3
    arr = np.zeros((256 * len(ty), 256 * len(tx), chans), np.uint8)

    def job(x, y):
        data = fetch(url_tpl.format(z=zoom, x=x, y=y), f'{prefix}-{zoom}-{x}-{y}')
        return x, y, np.asarray(Image.open(io.BytesIO(data)).convert(mode))

    with cf.ThreadPoolExecutor(6) as ex:
        futs = [ex.submit(job, x, y) for x in tx for y in ty]
        for i, f in enumerate(cf.as_completed(futs)):
            x, y, tile = f.result()
            arr[(y - ty[0]) * 256:(y - ty[0] + 1) * 256, (x - tx[0]) * 256:(x - tx[0] + 1) * 256] = tile
            print(f'\r{prefix}: {i + 1}/{len(futs)} tiles', end='', flush=True)
    print()
    return arr.astype(np.float32), tx[0] * 256, ty[0] * 256


def resample(arr, ox, oy, zoom, w, h):
    """Bilinear-sample `arr` (mercator mosaic) onto a w×h grid spanning the scene bounds."""
    xs = MIN_X + (np.arange(w) + 0.5) * (MAX_X - MIN_X) / w
    zs = MIN_Z + (np.arange(h) + 0.5) * (MAX_Z - MIN_Z) / h
    X, Z = np.meshgrid(xs, zs)
    lat, lon = scene_to_latlon(X, Z)
    px, py = merc(lat, lon, zoom)
    fx = px - ox - 0.5
    fy = py - oy - 0.5
    i0 = np.clip(np.floor(fx).astype(int), 0, arr.shape[1] - 2)
    j0 = np.clip(np.floor(fy).astype(int), 0, arr.shape[0] - 2)
    u = np.clip(fx - i0, 0, 1)[..., None]
    v = np.clip(fy - j0, 0, 1)[..., None]
    a = arr[j0, i0]
    b = arr[j0, i0 + 1]
    c = arr[j0 + 1, i0]
    d = arr[j0 + 1, i0 + 1]
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v


def blur(a, r):
    """Separable box blur (radius r cells), applied twice ≈ gaussian."""
    for _ in range(2):
        for axis in (0, 1):
            pad = [(0, 0)] * a.ndim
            pad[axis] = (r, r)
            p = np.pad(a, pad, mode='edge')
            c = np.cumsum(p, axis=axis, dtype=np.float64)
            c = np.concatenate([np.zeros_like(np.take(c, [0], axis=axis)), c], axis=axis)
            a = (np.take(c, range(2 * r + 1, c.shape[axis]), axis=axis) - np.take(c, range(0, c.shape[axis] - 2 * r - 1), axis=axis)) / (2 * r + 1)
    return a.astype(np.float32)


def main():
    W = int(round((MAX_X - MIN_X) / DEM_CELL))
    H = int(round((MAX_Z - MIN_Z) / DEM_CELL))

    # ── Elevation ──────────────────────────────────────────────────────────
    t, ox, oy = mosaic('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png', DEM_ZOOM, 'dem', 'RGB')
    elev = t[..., 0] * 256 + t[..., 1] + t[..., 2] / 256 - 32768
    dem = resample(elev[..., None], ox, oy, DEM_ZOOM, W, H)[..., 0]
    # The source is ~30 m data on a 10 m grid: smooth the stair-stepping out.
    dem = blur(dem, 2)
    dem_dm = np.clip(np.round(dem * 10), -32000, 32000).astype('<i2')
    dem_dm.tofile(os.path.join(OUT, 'dem.bin'))
    print(f'dem {W}x{H}  min {dem.min():.1f} m  max {dem.max():.1f} m')

    # ── Imagery ────────────────────────────────────────────────────────────
    t, ox, oy = mosaic('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', IMG_ZOOM, 'img', 'RGB')
    mpp = 156543.03392 * math.cos(math.radians(ORIGIN_LAT)) / 2**IMG_ZOOM
    IW = int(round((MAX_X - MIN_X) / mpp))
    IH = int(round((MAX_Z - MIN_Z) / mpp))
    img = resample(t, ox, oy, IMG_ZOOM, IW, IH)
    Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).save(os.path.join(OUT, 'imagery.jpg'), quality=82, optimize=True, progressive=True)
    print(f'imagery {IW}x{IH} ({mpp:.2f} m/px)')

    # ── Vegetation density (excess-green index, smoothed) on the DEM grid ──
    small = np.asarray(Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).resize((W, H), Image.BILINEAR), np.float32) / 255
    r, g, b = small[..., 0], small[..., 1], small[..., 2]
    exg = 2 * g - r - b
    bright = (r + g + b) / 3
    veg = np.clip((exg - 0.02) / 0.12, 0, 1) * np.clip((0.55 - bright) / 0.25, 0, 1)
    veg = blur(veg, 1)
    veg[dem < 0.5] = 0
    Image.fromarray((veg * 255).astype(np.uint8)).save(os.path.join(OUT, 'veg.png'), optimize=True)

    meta = {
        'origin': {'lat': ORIGIN_LAT, 'lon': ORIGIN_LON},
        'bounds': {'minX': MIN_X, 'maxX': MAX_X, 'minZ': MIN_Z, 'maxZ': MAX_Z},
        'dem': {'w': W, 'h': H, 'cell': DEM_CELL, 'scale': 0.1},
        'imagery': {'w': IW, 'h': IH, 'mpp': mpp},
        'attribution': 'Imagery © Esri, Maxar, Earthstar Geographics · Elevation: AWS Terrain Tiles (SRTM, Copernicus)',
    }
    with open(os.path.join(OUT, 'site.json'), 'w') as f:
        json.dump(meta, f, indent=2)
    print('wrote', os.path.abspath(OUT))


if __name__ == '__main__':
    sys.exit(main())
