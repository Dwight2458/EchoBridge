from __future__ import annotations

import struct


def wav_stream_header(sample_rate: int = 16000, channels: int = 1, bits_per_sample: int = 16) -> bytes:
    byte_rate = sample_rate * channels * bits_per_sample // 8
    block_align = channels * bits_per_sample // 8
    # Gummy accepts wav bytes for realtime recognition. For a live stream, use
    # a large data size so the header can precede an open-ended PCM stream.
    data_size = 0xFFFFFFFF
    riff_size = 36 + data_size

    return b"".join(
        [
            b"RIFF",
            struct.pack("<I", riff_size & 0xFFFFFFFF),
            b"WAVE",
            b"fmt ",
            struct.pack("<IHHIIHH", 16, 1, channels, sample_rate, byte_rate, block_align, bits_per_sample),
            b"data",
            struct.pack("<I", data_size),
        ],
    )

