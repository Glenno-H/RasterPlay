"""Build a single-sided standard CPC DATA disk containing ASCII BASIC."""
from pathlib import Path
from struct import pack

HERE = Path(__file__).resolve().parent
TRACKS = 40
SECTORS = 9
SECTOR_SIZE = 512
TRACK_SIZE = 256 + SECTORS * SECTOR_SIZE


def make_disk(source):
    program = source.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n") + b"\x1a"
    if len(program) > 16384:
        raise ValueError("REPLAY.BAS exceeds one CP/M extent")
    data = bytearray(b"\xe5" * (TRACKS * SECTORS * SECTOR_SIZE))
    # User 0, 8.3 name, extent 0, record count and 1 KiB allocation blocks.
    records = (len(program) + 127) // 128
    blocks = (records + 7) // 8
    data[:32] = (b"\0REPLAY  BAS\0\0\0" + bytes([records])
                 + bytes(range(2, 2 + blocks))).ljust(32, b"\0")
    data[2048:2048 + records * 128] = program.ljust(records * 128, b"\x1a")

    header = b"MV - CPCEMU Disk-File\r\nDisk-Info\r\n" + b"Replay".ljust(14)
    disk = bytearray((header + pack("<BBH", TRACKS, 1, TRACK_SIZE)).ljust(256, b"\0"))
    for track in range(TRACKS):
        info = b"Track-Info\r\n" + bytes(4) + bytes([track, 0, 0, 0, 2, SECTORS, 0x4e, 0xe5])
        for sector in range(SECTORS):
            info += bytes([track, 0, 0xc1 + sector, 2, 0, 0, 0, 0])
        disk.extend(info.ljust(256, b"\0"))
        offset = track * SECTORS * SECTOR_SIZE
        disk.extend(data[offset:offset + SECTORS * SECTOR_SIZE])
    return disk


if __name__ == "__main__":
    (HERE / "replay.dsk").write_bytes(make_disk((HERE / "REPLAY.BAS").read_bytes()))
