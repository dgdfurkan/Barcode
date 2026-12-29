#!/usr/bin/env python3
"""Sitenin sürümünü bir artırır.

    python3 araclar/surum-artir.py [js/a.js css/b.css ...]

Sürüm js/hizli-gecis.js içindeki YG'dir (20261229g: gün + o günün kaçıncı
yayını) ve hesap menüsünde "Sürüm 29.12.7" diye görünür. Her yayında bir kez
çalıştırılır; yazılan dosyaların `?v=`'si de bütün sayfalarda bu sürüme çekilir.
"""
import datetime
import glob
import os
import re
import sys

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))


def oku(p):
    with open(p, encoding='utf-8') as f:
        return f.read()


def yaz(p, s):
    with open(p, 'w', encoding='utf-8') as f:
        f.write(s)


HG = 'js/hizli-gecis.js'
hg = oku(HG)
eski = re.search(r"var YG = '(\d{8})([a-z])';", hg)
assert eski, 'YG bulunamadı'
bugun = max(datetime.date.today().strftime('%Y%m%d'), eski.group(1))
assert not (bugun == eski.group(1) and eski.group(2) == 'z'), 'bugün 26 yayın oldu'
yeni = bugun + (chr(ord(eski.group(2)) + 1) if bugun == eski.group(1) else 'a')
dosyalar = [HG, 'js/yeni-gorunum.js', 'css/yeni-gorunum.css'] + sys.argv[1:]
for d in dosyalar:
    assert os.path.exists(d), d + ' yok'

yaz(HG, hg.replace(eski.group(0), "var YG = '%s';" % yeni))
say = dict.fromkeys(dosyalar, 0)
for f in sorted(glob.glob('*.html') + glob.glob('*/index.html')):
    s = y = oku(f)
    for d in dosyalar:
        y, n = re.subn(r'(?<![\w/-])((?:\.\./|/)?' + re.escape(d) + r')\?v=[\w.\-]+', r'\1?v=' + yeni, y)
        say[d] += bool(n)
    if y != s:
        yaz(f, y)
print(yeni, ' '.join('%s:%d' % (d, n) for d, n in say.items()))
