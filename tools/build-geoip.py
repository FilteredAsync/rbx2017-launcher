#!/usr/bin/env python3
"""Makes Webserver/node/lib/geoip.bin, the server's address -> country table.

Reads the "delegated-extended" lists the five regional internet registries
publish (who holds which block of addresses, and in which country), joins
neighbouring blocks of one country and writes the table lib/geoip.js reads.
Run it again now and then; blocks move slowly.

    python tools/build-geoip.py [folder with lists downloaded earlier]
"""
import gzip
import ipaddress
import struct
import sys
import urllib.request
from pathlib import Path

LISTS = {
    'arin': 'https://ftp.arin.net/pub/stats/arin/delegated-arin-extended-latest',
    'ripencc': 'https://ftp.ripe.net/pub/stats/ripencc/delegated-ripencc-extended-latest',
    'apnic': 'https://ftp.apnic.net/stats/apnic/delegated-apnic-extended-latest',
    'lacnic': 'https://ftp.lacnic.net/pub/stats/lacnic/delegated-lacnic-extended-latest',
    'afrinic': 'https://ftp.afrinic.net/pub/stats/afrinic/delegated-afrinic-extended-latest',
}
OUT = Path(__file__).resolve().parent.parent / 'Webserver' / 'node' / 'lib' / 'geoip.bin'


def read(name, url, folder):
    if folder:
        return (folder / name).read_text('utf-8', 'replace')
    with urllib.request.urlopen(url, timeout=120) as answer:
        return answer.read().decode('utf-8', 'replace')


def joined(blocks, limit):
    """[(start, end, country)] -> [(start, country)], '--' for the gaps."""
    rows, position = [], 0
    for start, end, country in sorted(blocks):
        if start < position:
            start = position
        if start >= end:
            continue
        if start > position:
            rows.append((position, '--'))
        rows.append((start, country))
        position = end
    if position < limit:
        rows.append((position, '--'))
    out = []
    for start, country in rows:
        if not out or out[-1][1] != country:
            out.append((start, country))
    return out


def main():
    folder = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    four, six = [], []
    for name, url in LISTS.items():
        for line in read(name, url, folder).splitlines():
            part = line.split('|')
            if len(part) < 7 or part[6] not in ('allocated', 'assigned') or len(part[1]) != 2 or not part[1].isalpha():
                continue
            country = part[1].upper()
            if country in ('ZZ', 'EU', 'AP'):
                continue
            if part[2] == 'ipv4':
                start = int(ipaddress.IPv4Address(part[3]))
                four.append((start, start + int(part[4]), country))
            elif part[2] == 'ipv6':
                start = int(ipaddress.IPv6Address(part[3])) >> 80
                six.append((start, start + (1 << max(0, 48 - int(part[4]))), country))
    four, six = joined(four, 1 << 32), joined(six, 1 << 48)
    data = b'GEO1' + struct.pack('>II', len(four), len(six))
    data += b''.join(struct.pack('>I', start) + country.encode() for start, country in four)
    data += b''.join(start.to_bytes(6, 'big') + country.encode() for start, country in six)
    OUT.write_bytes(gzip.compress(data, 9, mtime=0))
    print(f'{len(four)} IPv4 and {len(six)} IPv6 rows, {OUT.stat().st_size // 1024} KB -> {OUT}')


if __name__ == '__main__':
    main()
