#!/usr/bin/env python3
"""Offline checks for the display helper's pure logic (no D-Bus, no hardware)."""

from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import display_bridge as db  # noqa: E402


class CapturePipelineTests(unittest.TestCase):
    def test_pipeline_asks_for_bgrx_and_limits_to_configured_size_and_rate(self) -> None:
        argv = db.build_capture_argv(86, 1440, 960, 15, 70)
        self.assertEqual(argv[0], "gst-launch-1.0")
        self.assertIn("path=86", argv)
        self.assertIn("client-name=ipad-screen", argv)
        caps = [part for part in argv if part.startswith("video/x-raw")]
        self.assertIn("video/x-raw,format=BGRx,width=1440,height=960,max-framerate=60/1", caps)
        self.assertIn("video/x-raw,format=I420,width=1440,height=960", caps)
        self.assertIn("video/x-raw,framerate=15/1", caps)
        self.assertIn("drop-only=true", argv)
        self.assertIn("jpegenc", argv)
        self.assertIn("quality=70", argv)
        self.assertIn("multipartmux", argv)
        self.assertEqual(argv[-2:], ["fdsink", "fd=1"])

    def test_pipeline_follows_other_widths_and_rates(self) -> None:
        argv = db.build_capture_argv(7, 1280, 800, 10, 85)
        self.assertIn("video/x-raw,format=BGRx,width=1280,height=800,max-framerate=60/1", argv)
        self.assertIn("video/x-raw,framerate=10/1", argv)
        self.assertIn("quality=85", argv)


class InputTranslationTests(unittest.TestCase):
    def test_pointer_maps_normalised_coordinates_to_logical_pixels(self) -> None:
        self.assertEqual(
            db.translate_command({"type": "pointer", "x": 0.5, "y": 0.25}, 1440, 960),
            [("motion", 720.0, 240.0)],
        )
        self.assertEqual(
            db.translate_command({"type": "pointer", "x": -3, "y": 9}, 1440, 960),
            [("motion", 0.0, 960.0)],
        )

    def test_pointer_rejects_non_numbers_and_nan(self) -> None:
        for bad in (
            {"type": "pointer", "x": "0.5", "y": 0.5},
            {"type": "pointer", "x": True, "y": 0.5},
            {"type": "pointer", "x": float("nan"), "y": 0.2},
            {"type": "pointer", "x": 0.2},
        ):
            self.assertEqual(db.translate_command(bad, 1440, 960), [])

    def test_buttons_use_left_middle_right_evdev_codes(self) -> None:
        self.assertEqual(db.translate_command({"type": "button", "button": 0, "down": True}, 1440, 960), [("button", 272, True)])
        self.assertEqual(db.translate_command({"type": "button", "button": 1, "down": False}, 1440, 960), [("button", 274, False)])
        self.assertEqual(db.translate_command({"type": "button", "button": 2, "down": True}, 1440, 960), [("button", 273, True)])
        self.assertEqual(db.translate_command({"type": "button", "button": 5, "down": True}, 1440, 960), [])
        self.assertEqual(db.translate_command({"type": "button", "button": 0, "down": 1}, 1440, 960), [])

    def test_scroll_uses_finger_or_wheel_flags_and_finish(self) -> None:
        self.assertEqual(
            db.translate_command({"type": "scroll", "dx": 1.5, "dy": -12, "source": "touch"}, 1440, 960),
            [("axis", 1.5, -12.0, 4)],
        )
        self.assertEqual(
            db.translate_command({"type": "scroll", "dx": 0, "dy": 10, "source": "wheel"}, 1440, 960),
            [("axis", 0.0, 10.0, 2)],
        )
        self.assertEqual(
            db.translate_command({"type": "scrollEnd", "source": "touch"}, 1440, 960),
            [("axis", 0.0, 0.0, 5)],
        )
        self.assertEqual(
            db.translate_command({"type": "scrollEnd", "source": "wheel"}, 1440, 960),
            [("axis", 0.0, 0.0, 3)],
        )
        self.assertEqual(
            db.translate_command({"type": "scroll", "dx": 5000, "dy": -5000}, 1440, 960),
            [("axis", 2000.0, -2000.0, 4)],
        )
        self.assertEqual(db.translate_command({"type": "scroll", "dx": 0, "dy": 0}, 1440, 960), [])

    def test_tap_presses_modifiers_around_the_key_and_releases_them(self) -> None:
        self.assertEqual(
            db.translate_command({"type": "tap", "key": 46, "mods": ["ctrl"]}, 1440, 960),
            [("key", 29, True), ("key", 46, True), ("key", 46, False), ("key", 29, False)],
        )
        self.assertEqual(
            db.translate_command({"type": "tap", "key": 30, "mods": ["shift", "ctrl"]}, 1440, 960),
            [
                ("key", 29, True),
                ("key", 42, True),
                ("key", 30, True),
                ("key", 30, False),
                ("key", 42, False),
                ("key", 29, False),
            ],
        )
        self.assertEqual(
            db.translate_command({"type": "tap", "key": 28, "mods": ["meta", "meta", "bogus"]}, 1440, 960),
            [("key", 125, True), ("key", 28, True), ("key", 28, False), ("key", 125, False)],
        )

    def test_tap_rejects_bad_key_codes_and_modifier_types(self) -> None:
        for bad in (
            {"type": "tap", "key": 0},
            {"type": "tap", "key": 256},
            {"type": "tap", "key": True},
            {"type": "tap", "key": "46"},
            {"type": "tap", "key": 46, "mods": "ctrl"},
        ):
            self.assertEqual(db.translate_command(bad, 1440, 960), [])

    def test_view_only_blocks_every_input_action(self) -> None:
        commands = [
            {"type": "pointer", "x": 0.5, "y": 0.5},
            {"type": "button", "button": 0, "down": True},
            {"type": "scroll", "dx": 1, "dy": 2},
            {"type": "scrollEnd"},
            {"type": "tap", "key": 46, "mods": ["ctrl"]},
            {"type": "unknown"},
            "not a dict",
        ]
        for command in commands:
            self.assertEqual(db.translate_command(command, 1440, 960, view_only=True), [])

    def test_unknown_commands_are_ignored(self) -> None:
        self.assertEqual(db.translate_command({"type": "exec", "arg": "rm -rf /"}, 1440, 960), [])
        self.assertEqual(db.translate_command({"type": "key", "key": "a"}, 1440, 960), [])


class MultipartParserTests(unittest.TestCase):
    @staticmethod
    def part(payload: bytes) -> bytes:
        return (
            b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
            + str(len(payload)).encode()
            + b"\r\n\r\n"
            + payload
            + b"\r\n"
        )

    def test_parses_multiple_frames_split_across_chunks(self) -> None:
        first = b"\xff\xd8first\xff\xd9"
        second = b"\xff\xd8second-frame\xff\xd9"
        stream = self.part(first) + self.part(second)
        parser = db.MultipartParser()
        frames: list[bytes] = []
        for byte in stream:
            frames.extend(parser.feed(bytes([byte])))
        self.assertEqual(frames, [first, second])

    def test_handles_bad_headers_and_oversized_lengths(self) -> None:
        parser = db.MultipartParser(max_payload=16)
        stream = (
            b"--frame\r\nNo-Length: yes\r\n\r\njunk"
            + b"--frame\r\nContent-Length: 99\r\n\r\nshort"
            + self.part(b"\xff\xd8ok\xff\xd9")
        )
        frames = parser.feed(stream)
        self.assertEqual(frames, [b"\xff\xd8ok\xff\xd9"])

    def test_frame_prefix_matches_bridge_protocol(self) -> None:
        # Sanity check the constants both ends rely on.
        self.assertEqual(db.MAX_JPEG_BYTES, 8 * 1024 * 1024)
        self.assertEqual(db.EVDEV_BUTTONS, {0: 272, 1: 274, 2: 273})


if __name__ == "__main__":
    unittest.main()
