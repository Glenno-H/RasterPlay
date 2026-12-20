"""Tiny original test ROMs, one per system, each filling the screen with one colour.

Everything here is hand-assembled from scratch (no third-party code or logos).
rom(system_id) returns (filename, bytes); EXPECTED maps system id to the RGB
colour the core should show in the middle of the screen (approximate).

Header notes:
  * Cartridge logos and checksums are left blank where the core does not check
    them (Game Boy logo, GBA logo). Cores that do check get a correct checksum.
"""
import struct


def pad(data, size, fill=0):
    assert len(data) <= size, (len(data), size)
    return bytes(data) + bytes([fill]) * (size - len(data))


# ---------------------------------------------------------------- NES (fceumm)
def nes():
    code = bytes([
        0x78,                    # sei
        0xD8,                    # cld
        0xA2, 0x40, 0x8E, 0x17, 0x40,  # ldx #$40 ; stx $4017 (frame IRQ off)
        0xA2, 0xFF, 0x9A,        # ldx #$ff ; txs
        0xE8,                    # inx            (x = 0)
        0x8E, 0x00, 0x20,        # stx $2000      (NMI off)
        0x8E, 0x01, 0x20,        # stx $2001      (rendering off)
        0x8E, 0x10, 0x40,        # stx $4010      (DMC IRQ off)
        0x2C, 0x02, 0x20, 0x10, 0xFB,  # w1: bit $2002 ; bpl w1
        0x2C, 0x02, 0x20, 0x10, 0xFB,  # w2: bit $2002 ; bpl w2   (PPU warm-up)
        0xA9, 0x3F, 0x8D, 0x06, 0x20,  # lda #$3f ; sta $2006
        0xA9, 0x00, 0x8D, 0x06, 0x20,  # lda #$00 ; sta $2006   (PPU addr $3F00)
        0xA9, 0x21, 0x8D, 0x07, 0x20,  # lda #$21 ; sta $2007   (universal backdrop)
        0xA9, 0x3F, 0x8D, 0x06, 0x20,  # park the PPU address on the palette
        0xA9, 0x00, 0x8D, 0x06, 0x20,  #   so rendering-off shows the backdrop
        0x8D, 0x05, 0x20, 0x8D, 0x05, 0x20,  # sta $2005 x2 (scroll 0,0)
        0xA9, 0x0A, 0x8D, 0x01, 0x20,  # lda #$0a ; sta $2001 (show background)
        0x4C, 0x00, 0x00,        # jmp *   (address patched below)
    ])
    loop = 0x8000 + len(code) - 3
    code = code[:-2] + struct.pack("<H", loop)
    prg = bytearray(0x4000)
    prg[:len(code)] = code
    prg[0x3FFA:0x4000] = struct.pack("<HHH", 0x8000, 0x8000, 0x8000)  # NMI, RESET, IRQ
    # iNES: 1 x 16K PRG, 1 x 8K CHR (all zero => every tile pixel is colour 0), mapper 0
    header = b"NES\x1a" + bytes([1, 1, 0, 0]) + bytes(8)
    return "synthetic.nes", header + bytes(prg) + bytes(0x2000)


# --------------------------------------------------------- Game Boy / Color
def gameboy_header(rom, cgb):
    rom[0x100:0x104] = bytes([0x00, 0xC3, 0x50, 0x01])        # nop ; jp $0150
    rom[0x134:0x13A] = b"SYNTH\0"                              # title
    rom[0x143] = 0xC0 if cgb else 0x00                         # CGB only / DMG
    rom[0x147:0x14A] = bytes([0x00, 0x00, 0x00])               # ROM only, 32K, no RAM
    rom[0x14A] = 0x01
    check = 0
    for b in rom[0x134:0x14D]:
        check = (check - b - 1) & 0xFF
    rom[0x14D] = check                                         # header checksum


def clear_vram():
    return bytes([
        0x21, 0x00, 0x80,        # ld hl,$8000
        0x01, 0x00, 0x20,        # ld bc,$2000
        0xAF,                    # c: xor a
        0x22,                    # ld (hl+),a
        0x0B,                    # dec bc
        0x78, 0xB1,              # ld a,b ; or c
        0x20, 0xF9,              # jr nz,c
    ])


def gb():
    code = bytes([
        0xF3,                    # di
        0xAF, 0xE0, 0x40,        # xor a ; ldh ($40),a      LCD off
    ]) + clear_vram() + bytes([
        0x21, 0x00, 0x80,        # ld hl,$8000              tile 0
        0x06, 0x08,              # ld b,8
        0x3E, 0xFF, 0x22,        # r: ld a,$ff ; ld (hl+),a  low plane = 1
        0xAF, 0x22,              # xor a ; ld (hl+),a        high plane = 0 => colour 1
        0x05, 0x20, 0xF8,        # dec b ; jr nz,r
        0x3E, 0xE4, 0xE0, 0x47,  # ld a,$e4 ; ldh ($47),a   BGP
        0x3E, 0x91, 0xE0, 0x40,  # ld a,$91 ; ldh ($40),a   LCD on, BG on
        0x18, 0xFE,              # jr *
    ])
    rom = bytearray(0x8000)
    gameboy_header(rom, False)
    rom[0x150:0x150 + len(code)] = code
    return "synthetic.dmg", bytes(rom)


def gbc():
    colour = 0x03E0              # RGB555 green
    code = bytes([
        0xF3,                    # di
        0xAF, 0xE0, 0x40,        # xor a ; ldh ($40),a      LCD off
    ]) + clear_vram() + bytes([
        0x3E, 0x80, 0xE0, 0x68,  # ld a,$80 ; ldh ($68),a   BCPS: index 0, auto-increment
        0x3E, colour & 0xFF, 0xE0, 0x69,   # ldh ($69),a    palette 0 colour 0 low
        0x3E, colour >> 8, 0xE0, 0x69,     # ldh ($69),a    high
        0x3E, 0x91, 0xE0, 0x40,  # ld a,$91 ; ldh ($40),a   LCD on, BG on
        0x18, 0xFE,              # jr *
    ])
    rom = bytearray(0x8000)
    gameboy_header(rom, True)
    rom[0x150:0x150 + len(code)] = code
    return "synthetic.gbc", bytes(rom)


# --------------------------------------------------------------- GBA (mgba)
def gba():
    colour = 0x03E0              # BGR555 green
    words = [
        0xEA00002E,              # 0000: b $C0 (skip the header)
    ]
    rom = bytearray(0x400)
    rom[0:4] = struct.pack("<I", words[0])
    rom[0xA0:0xAC] = b"SYNTHETIC\0\0\0"                    # title
    rom[0xB2] = 0x96                                         # fixed value
    check = 0
    for b in rom[0xA0:0xBD]:
        check = (check - b) & 0xFF
    rom[0xBD] = (check - 0x19) & 0xFF                        # complement check
    code = [
        0xE3A00301,              # C0: mov r0,#0x04000000   (DISPCNT)
        0xE3A01B01,              # C4: mov r1,#0x400
        0xE2811003,              # C8: add r1,r1,#3         mode 3 + BG2
        0xE1C010B0,              # CC: strh r1,[r0]
        0xE3A00406,              # D0: mov r0,#0x06000000   (VRAM)
        0xE59F1010,              # D4: ldr r1,[pc,#16]      colour pair
        0xE59F2010,              # D8: ldr r2,[pc,#16]      word count
        0xE4801004,              # DC: l: str r1,[r0],#4
        0xE2522001,              # E0: subs r2,r2,#1
        0x1AFFFFFC,              # E4: bne l
        0xEAFFFFFE,              # E8: b *
        colour | colour << 16,   # EC: literal
        240 * 160 // 2,          # F0: literal
    ]
    rom[0xC0:0xC0 + 4 * len(code)] = struct.pack("<%dI" % len(code), *code)
    return "synthetic.gba", bytes(rom)


# ----------------------------------------- Master System / Game Gear / SG-1000
def vdp_regs(pairs):
    out = bytearray()
    for reg, value in pairs:
        out += bytes([0x3E, value, 0xD3, 0xBF, 0x3E, 0x80 | reg, 0xD3, 0xBF])  # ld a,v ; out ($bf),a x2
    return bytes(out)


def z80_header(rom, region_size):
    rom[0x7FF0:0x7FF8] = b"TMR SEGA"
    rom[0x7FFF] = region_size
    total = sum(rom[:0x7FF0]) & 0xFFFF
    rom[0x7FFA:0x7FFC] = struct.pack("<H", total)


def sms():
    colour = 0x0C                # 00BBGGRR: green
    code = bytes([
        0xF3,                    # di
        0xED, 0x56,              # im 1
        0x31, 0xF0, 0xDF,        # ld sp,$dff0
        0x3E, 0x00, 0xD3, 0xBF,  # ld a,0 ; out ($bf),a
        0x3E, 0xC0, 0xD3, 0xBF,  # ld a,$c0 ; out ($bf),a   CRAM address 0
        0x06, 0x20,              # ld b,32
        0x3E, colour, 0xD3, 0xBE,  # l: ld a,colour ; out ($be),a
        0x10, 0xFA,              # djnz l
    ]) + vdp_regs([(0, 0x04), (1, 0x00), (7, 0x00)]) + bytes([
        0x18, 0xFE,              # jr *
    ])
    rom = bytearray(0x8000)
    rom[:len(code)] = code
    z80_header(rom, 0x4C)        # export SMS, 32K
    return "synthetic.sms", bytes(rom)


def gamegear():
    colour = 0x00F0              # 0BGR: green
    code = bytes([
        0xF3, 0xED, 0x56,        # di ; im 1
        0x31, 0xF0, 0xDF,        # ld sp,$dff0
        0x3E, 0x00, 0xD3, 0xBF,
        0x3E, 0xC0, 0xD3, 0xBF,  # CRAM address 0
        0x06, 0x20,              # ld b,32 colours
        0x3E, colour & 0xFF, 0xD3, 0xBE,   # l: ld a,lo ; out ($be),a
        0x3E, colour >> 8, 0xD3, 0xBE,     # ld a,hi ; out ($be),a
        0x10, 0xF6,              # djnz l
    ]) + vdp_regs([(0, 0x04), (1, 0x00), (7, 0x00)]) + bytes([
        0x18, 0xFE,
    ])
    rom = bytearray(0x8000)
    rom[:len(code)] = code
    z80_header(rom, 0x6C)        # Game Gear international, 32K
    return "synthetic.gg", bytes(rom)


def sg1000():
    colour = 0x0C                # TMS9918 "dark green"
    code = bytes([
        0xF3,                    # di
        0x31, 0xF0, 0xC3,        # ld sp,$c3f0
    ]) + vdp_regs([(0, 0x00), (1, 0x00), (7, colour)]) + bytes([
        0x18, 0xFE,
    ])
    return "synthetic.sg", pad(code, 0x4000)


# ------------------------------------------------------------- Mega Drive
def megadrive(sega32x=False):
    colour = 0x00E0              # 0BBB0GGG0RRR0: green
    code = bytes.fromhex(
        "33FC8004 00C00004"      # move.w #$8004,$C00004   reg 0
        "33FC8144 00C00004"      # move.w #$8144,$C00004   reg 1: display on, mode 5
        "33FC8F02 00C00004"      # reg 15: auto-increment 2
        "33FC8700 00C00004"      # reg 7: backdrop = palette 0 colour 0
        "23FCC0000000 00C00004"  # move.l #$C0000000,$C00004   CRAM write at 0
        + "33FC%04X 00C00000" % colour +  # move.w #colour,$C00000
        "60FE"                   # bra *
    )
    rom = bytearray(0x10000)
    rom[0:4] = struct.pack(">I", 0x00FF0000)           # initial SSP
    for i in range(1, 64):                              # every vector -> $200
        rom[i * 4:i * 4 + 4] = struct.pack(">I", 0x200)
    rom[0x100:0x110] = b"SEGA MEGA DRIVE "
    rom[0x110:0x120] = b"(C)SYNT 2026.JAN"
    rom[0x120:0x150] = b"SYNTHETIC TEST ROM".ljust(0x30)
    rom[0x150:0x180] = b"SYNTHETIC TEST ROM".ljust(0x30)
    rom[0x180:0x18E] = b"GM 00000000-00"
    rom[0x190:0x1A0] = b"J".ljust(16)
    rom[0x1A0:0x1A8] = struct.pack(">II", 0, len(rom) - 1)
    rom[0x1A8:0x1B0] = struct.pack(">II", 0xFF0000, 0xFFFFFF)
    rom[0x1F0:0x200] = b"JUE".ljust(16)
    rom[0x200:0x200 + len(code)] = code
    if sega32x:
        # 32X: the adapter's boot code jumps to the cartridge's 68000 entry at $3F0.
        rom[0x100:0x110] = b"SEGA 32X        "
        rom[0x3F0:0x3F0 + len(code)] = code
    total = sum(struct.unpack(">%dH" % ((len(rom) - 0x200) // 2), rom[0x200:])) & 0xFFFF
    rom[0x18E:0x190] = struct.pack(">H", total)
    return ("synthetic.32x" if sega32x else "synthetic.md"), bytes(rom)


# ------------------------------------------------- PC Engine (mednafen_pce)
def pce():
    def vdc(reg, value):
        return bytes([0xA9, reg, 0x8D, 0x00, 0x00,               # lda #reg ; sta $0000
                      0xA9, value & 0xFF, 0x8D, 0x02, 0x00,       # lda #lo  ; sta $0002
                      0xA9, value >> 8, 0x8D, 0x03, 0x00])        # lda #hi  ; sta $0003
    colour = 0x1C0               # GGGRRRBBB: green
    code = bytes([
        0x78,                    # sei
        0xD4,                    # csh
        0xD8,                    # cld
        0xA9, 0xFF, 0x53, 0x01,  # lda #$ff ; tam #1   MPR0 = I/O
        0xA9, 0xF8, 0x53, 0x02,  # lda #$f8 ; tam #2   MPR1 = RAM
        0xA2, 0xFF, 0x9A,        # ldx #$ff ; txs
    ]) + vdc(0x05, 0x0000) + vdc(0x09, 0x0000) + vdc(0x0A, 0x0202) + vdc(0x0B, 0x031F) \
        + vdc(0x0C, 0x0F02) + vdc(0x0D, 0x00EF) + vdc(0x0E, 0x0004) + bytes([
        0x9C, 0x02, 0x04,        # stz $0402   VCE colour index low
        0x9C, 0x03, 0x04,        # stz $0403   high
        0xA2, 0x00,              # ldx #0
        0xA0, 0x02,              # ldy #2      2 x 256 palette entries
        0xA9, colour & 0xFF, 0x8D, 0x04, 0x04,   # l: lda #lo ; sta $0404
        0xA9, colour >> 8, 0x8D, 0x05, 0x04,     # lda #hi ; sta $0405
        0xCA, 0xD0, 0xF3,        # dex ; bne l
        0x88, 0xD0, 0xF0,        # dey ; bne l
        0x80, 0xFE,              # bra *
    ])
    rom = bytearray(0x2000)
    rom[:len(code)] = code
    for vector in range(0x1FF6, 0x2000, 2):
        rom[vector:vector + 2] = struct.pack("<H", 0xE000)   # IRQ2..RESET -> start
    return "synthetic.pce", bytes(rom)


# ------------------------------------------------------ Atari 2600 (stella)
def atari2600():
    colour = 0x96
    code = bytes([
        0x78, 0xD8,              # sei ; cld
        0xA2, 0xFF, 0x9A,        # ldx #$ff ; txs
        0xA9, 0x00,              # lda #0
        0x95, 0x00, 0xCA, 0xD0, 0xFB,   # c: sta $00,x ; dex ; bne c   (clear TIA + RAM)
        # frame ($F00C)
        0xA9, 0x02, 0x85, 0x00,  # lda #2 ; sta VSYNC
        0x85, 0x02, 0x85, 0x02, 0x85, 0x02,  # sta WSYNC x3
        0xA9, 0x00, 0x85, 0x00,  # lda #0 ; sta VSYNC
        0xA9, 0x02, 0x85, 0x01,  # lda #2 ; sta VBLANK
        0xA2, 0x25,              # ldx #37
        0x85, 0x02, 0xCA, 0xD0, 0xFB,   # v: sta WSYNC ; dex ; bne v
        0xA9, 0x00, 0x85, 0x01,  # lda #0 ; sta VBLANK
        0xA9, colour, 0x85, 0x09,  # lda #colour ; sta COLUBK
        0xA2, 0xC0,              # ldx #192
        0x85, 0x02, 0xCA, 0xD0, 0xFB,   # k: sta WSYNC ; dex ; bne k
        0xA9, 0x02, 0x85, 0x01,  # overscan: lda #2 ; sta VBLANK
        0xA2, 0x1E,              # ldx #30
        0x85, 0x02, 0xCA, 0xD0, 0xFB,   # o: sta WSYNC ; dex ; bne o
        0x4C, 0x0C, 0xF0,        # jmp frame
    ])
    rom = bytearray(0x1000)
    rom[:len(code)] = code
    rom[0xFFA:0x1000] = struct.pack("<HHH", 0xF000, 0xF000, 0xF000)
    return "synthetic.a26", bytes(rom)


# ------------------------------------------------------------ C64 (vice)
def c64():
    # BASIC stub "10 SYS2061" then machine code at $080D
    stub = bytes([0x0B, 0x08, 0x0A, 0x00, 0x9E]) + b"2061" + bytes([0x00, 0x00, 0x00])
    code = bytes([
        0x78,                    # sei
        0xA9, 0x02,              # lda #2 (red)
        0x8D, 0x20, 0xD0,        # sta $d020 border
        0x8D, 0x21, 0xD0,        # sta $d021 background
        0x4C, 0x00, 0x00,        # jmp * (patched)
    ])
    code = code[:-2] + struct.pack("<H", 0x080D + len(code) - 3)
    return "synthetic.prg", struct.pack("<H", 0x0801) + pad(stub + code, 0x100)


# --------------------------------------------------------- ZX Spectrum (fuse)
def zxspectrum():
    paper = 2                    # red
    header = bytearray(30)
    header[6:8] = struct.pack("<H", 0x8000)    # PC (version 1 snapshot)
    header[8:10] = struct.pack("<H", 0xFF00)   # SP
    header[12] = paper << 1                    # border colour, not compressed
    header[27] = 0                             # IFF1 off
    header[29] = 1                             # IM 1
    ram = bytearray(0xC000)                    # $4000..$FFFF
    ram[0x1800:0x1B00] = bytes([paper << 3] * 0x300)   # attributes: paper colour, black ink
    ram[0x4000:0x4002] = bytes([0x18, 0xFE])   # $8000: jr *
    return "synthetic.z80", bytes(header) + bytes(ram)


# ------------------------------------------- WonderSwan Color (mednafen_wswan)
def wonderswan():
    colour = 0x00F0              # 0RGB: green
    code = bytes([
        0xFA,                    # cli
        0x31, 0xC0,              # xor ax,ax
        0x8E, 0xD8,              # mov ds,ax
        0xC7, 0x06, 0x00, 0xFE, colour & 0xFF, colour >> 8,  # mov word [$FE00],colour  (palette 0 colour 0)
        0xB0, 0x80, 0xE6, 0x60,  # mov al,$80 ; out $60,al    colour mode
        0xB0, 0x00, 0xE6, 0x01,  # mov al,0 ; out $01,al      background = palette 0 colour 0
        0xB0, 0x01, 0xE6, 0x00,  # mov al,1 ; out $00,al      background layer on
        0xEB, 0xFE,              # jmp short *
    ])
    rom = bytearray(0x10000)
    rom[:len(code)] = code
    # Footer: jmp far F000:0000 (the 64K ROM is mapped at the top of the address space)
    rom[0xFFF0:0x10000] = bytes([0xEA, 0x00, 0x00, 0x00, 0xF0, 0x00, 0x00, 0x01,
                                 0x00, 0x00, 0x01, 0x00, 0x04, 0x00, 0x00, 0x00])
    rom[0xFFFE:0x10000] = struct.pack("<H", sum(rom[:0xFFFE]) & 0xFFFF)
    return "synthetic.wsc", bytes(rom)


# -------------------------------------- Neo Geo Pocket Color (mednafen_ngp)
def ngp():
    colour = 0x00F0              # 0BGR: green

    def ld_byte(address, value):   # ld (nn),#imm8
        return bytes([0xF1, address & 0xFF, address >> 8, 0x00, value])

    code = (
        ld_byte(0x8002, 0) + ld_byte(0x8003, 0)          # window origin 0,0
        + ld_byte(0x8004, 160) + ld_byte(0x8005, 152)    # window size: whole screen
        + bytes([0xF1, 0xE0, 0x83, 0x02, colour & 0xFF, colour >> 8])  # ld (nn),#imm16: background palette 0
        + ld_byte(0x8118, 0x80)                          # colour background, palette index 0
        + bytes([0x68, 0xFE])                            # jr t,*
    )
    rom = bytearray(0x10000)
    rom[0:28] = b"COPYRIGHT BY SNK CORPORATION"
    rom[0x1C:0x20] = struct.pack("<I", 0x200040)         # start address
    rom[0x20:0x22] = struct.pack("<H", 0xFFFF)           # catalogue number
    rom[0x23] = 0x10                                     # colour game
    rom[0x24:0x30] = b"SYNTHETIC".ljust(12, b"\0")
    rom[0x40:0x40 + len(code)] = code
    return "synthetic.ngp", bytes(rom)


# ------------------------------------------------ Atari 7800 (prosystem)
def atari7800():
    colour = 0x56
    code = bytes([
        0x78, 0xD8,              # sei ; cld
        0xA2, 0xFF, 0x9A,        # ldx #$ff ; txs
        0xA9, 0x07, 0x85, 0x01,  # lda #7 ; sta INPTCTRL    (Maria on, locked)
        0xA9, 0x00,              # lda #0
        0x8D, 0x00, 0x18,        # sta $1800                zone display list: empty
        0x8D, 0x01, 0x18,        # sta $1801                (second byte 0 ends the list)
        0xA2, 0x00,              # ldx #0
        0xA9, 0x0F, 0x9D, 0x00, 0x19, 0xE8,   # l: lda #$0f ; sta $1900,x ; inx   zone of 16 lines
        0xA9, 0x18, 0x9D, 0x00, 0x19, 0xE8,   # lda #$18 ; sta $1900,x ; inx      list address high
        0xA9, 0x00, 0x9D, 0x00, 0x19, 0xE8,   # lda #$00 ; sta $1900,x ; inx      list address low
        0xE0, 0x30,              # cpx #48   (16 zones)
        0xD0, 0xEA,              # bne l
        0xA9, 0x19, 0x85, 0x2C,  # lda #$19 ; sta DPPH
        0xA9, 0x00, 0x85, 0x30,  # lda #$00 ; sta DPPL
        0xA9, colour, 0x85, 0x20,  # lda #colour ; sta BACKGRND
        0xA9, 0x40, 0x85, 0x3C,  # lda #$40 ; sta CTRL      normal DMA
        0x4C, 0x00, 0xC0,        # jmp * (patched)
    ])
    code = code[:-2] + struct.pack("<H", 0xC000 + len(code) - 3)
    cart = bytearray(0x4000)
    cart[:len(code)] = code
    cart[0x3FFA:0x4000] = struct.pack("<HHH", 0xC000, 0xC000, 0xC000)
    header = bytearray(128)
    header[0] = 1
    header[1:10] = b"ATARI7800"
    header[17:26] = b"SYNTHETIC"
    header[49:53] = struct.pack(">I", len(cart))
    header[55] = 1               # joystick
    header[56] = 1
    header[100:128] = b"ACTUAL CART DATA STARTS HERE"
    return "synthetic.a78", bytes(header) + bytes(cart)


# --------------------------------------------- Virtual Boy (beetle_vb, NEC V810)
def vb():
    def hw(*words):
        return struct.pack("<%dH" % len(words), *words)

    def movhi(imm, rs, rd):       # rd = rs + (imm << 16)
        return hw(0x2F << 10 | rd << 5 | rs, imm)

    def movea(imm, rs, rd):       # rd = rs + sext(imm)
        return hw(0x28 << 10 | rd << 5 | rs, imm & 0xFFFF)

    def sth(rd, disp, base):      # st.h rd, disp[base]
        return hw(0x35 << 10 | rd << 5 | base, disp & 0xFFFF)

    def write(base, offset, value):   # r7 = value ; [base + offset] = r7
        return movea(value, 0, 7) + sth(7, offset, base)

    code = (
        movhi(0x0006, 0, 6) + movea(0xF800, 6, 6)           # r6 = $0005F800 (VIP registers)
        + movhi(0x0004, 0, 8) + movea(0xDC00, 8, 8)         # r8 = $0003DC00 (column table)
        + movea(0x00FE, 0, 7) + movea(0x0200, 0, 9)         # r7 = $fe ; r9 = 512 halfwords
        + sth(7, 0, 8)                                       # l: st.h r7,0[r8]
        + hw(0x11 << 10 | 8 << 5 | 2)                        # add 2,r8
        + hw(0x11 << 10 | 9 << 5 | 0x1F)                     # add -1,r9
        + hw(0x8000 | 0xA << 9 | (-8 & 0x1FF))               # bne l
        + write(6, 0x24, 0x7F) + write(6, 0x26, 0x7F)       # BRTA, BRTB
        + write(6, 0x28, 0x7F) + write(6, 0x2A, 0x00)       # BRTC, REST
        + write(6, 0x2E, 0x00)                               # FRMCYC
        + write(6, 0x70, 0x03)                               # BKCOL = colour 3 (BRTC)
        + write(6, 0x42, 0x0002)                             # XPCTRL: drawing on
        + write(6, 0x22, 0x0302)                             # DPCTRL: display, sync, RE
        + hw(0x8000 | 0x5 << 9)                              # br *
    )
    size = 0x4000
    rom = bytearray(size)
    rom[:len(code)] = code
    header = size - 0x220
    rom[header:header + 20] = b"SYNTHETIC TEST ROM  "
    rom[header + 25:header + 27] = b"00"
    rom[header + 27:header + 31] = b"SYNT"
    # Reset vector $FFFFFFF0: jr to the start of the ROM ($FFFFC000)
    disp = -(size - 16) & 0x3FFFFFF
    rom[size - 16:size - 12] = hw(0x2A << 10 | disp >> 16, disp & 0xFFFF)
    return "synthetic.vb", bytes(rom)


def commodore_basic(start, register, value):
    # BASIC 10 POKE register,value:GOTO10, loaded at the machine's BASIC start.
    line = bytes([0x97]) + f"{register},{value}:".encode() + bytes([0x89]) + b"10"
    return "colour.prg", struct.pack("<HHH", start, start + len(line) + 5, 10) + line + bytes(3)


def dos():
    # VGA mode 13h, fill 64000 pixels at A000:0000 with palette colour 4.
    return "synthetic.com", bytes.fromhex(
        "b8 13 00 cd 10 b8 00 a0 8e c0 31 ff b9 00 fa b0 04 f3 aa eb fe"
    )


_ROMS = {
    "vic20": lambda: commodore_basic(0x1001, 0x900F, 0x2A),
    "plus4": lambda: commodore_basic(0x1001, 0xFF15, 0x32),
    "c128": lambda: commodore_basic(0x1C01, 0xD021, 2),
    "dos": dos, "sgx": lambda: ("synthetic.sgx", pce()[1]),
    "nes": nes, "gb": gb, "gbc": gbc, "gba": gba, "mastersystem": sms,
    "gamegear": gamegear, "megadrive": megadrive, "pce": pce,
    "atari2600": atari2600, "vb": vb, "atari7800": atari7800, "ngp": ngp, "wonderswan": wonderswan, "sega32x": lambda: megadrive(True), "sg1000": sg1000, "c64": c64, "zxspectrum": zxspectrum,
}

# Approximate centre colour the core should show.
EXPECTED = {
    "vic20": (139, 53, 24), "plus4": (130, 60, 54), "c128": (122, 65, 50),
    "dos": (170, 0, 0), "sgx": (0, 255, 0),
    "nes": (60, 190, 255), "gb": (165, 162, 165), "gbc": (132, 202, 74),
    "gba": (0, 250, 0), "mastersystem": (0, 255, 0), "gamegear": (0, 255, 0),
    "megadrive": (0, 238, 0), "vb": (255, 0, 0), "atari7800": (197, 65, 214), "ngp": (0, 255, 0), "wonderswan": (0, 255, 0), "sega32x": (0, 238, 0), "pce": (0, 255, 0), "atari2600": (66, 113, 197),
    "sg1000": (33, 174, 58), "c64": (136, 57, 50), "zxspectrum": (197, 0, 0),
}


def rom(system_id):
    return _ROMS[system_id]()
