"""Temporary event animations with a timeout and a priority.

Every animation renders one frame for the four zones as ``(colour, alpha)``.
The manager keeps one animation visible, queues the rest by priority and
preempts a lower priority event when something more urgent arrives (a
notification outranks a build finishing). An exclusive animation hides the
layers underneath: a wave turns the whole keyboard dark, plays across it
and the battery bar comes back when the wave expires.
"""

from __future__ import annotations

import math
from typing import Callable

from .color import RGB, clamp, smoothstep

Pixel = tuple[RGB, float]

EMPTY: list[Pixel] = [((0, 0, 0), 0.0)] * 4

GREEN = (46, 220, 112)
CHARGE_GREEN = (60, 240, 130)
YELLOW = (255, 205, 32)
RED = (255, 63, 54)
POWER_GREEN = (60, 240, 130)
WHITE = (245, 245, 255)
PURPLE = (168, 84, 255)
SPEAKING = (150, 190, 255)
WARM = (255, 140, 40)


def burst_envelope(
    seconds: float,
    bursts: int,
    on: float,
    off: float,
    soft: float,
) -> float:
    """On/off flashes with a short soft edge, instead of a hard square."""
    period = on + off
    for index in range(bursts):
        start = index * period
        if start <= seconds < start + on:
            return max(
                0.0,
                min(1.0, (seconds - start) / soft, (start + on - seconds) / soft),
            )
    return 0.0


class Animation:
    name = "event"
    group = "event"
    priority = 50
    #: While an exclusive animation is visible the battery bar, the typing
    #: glow and the heat ends underneath are hidden: the animation alone is
    #: on the keyboard. Event waves use this, so the previous light is gone.
    exclusive = False

    def __init__(
        self,
        duration: float,
        color: RGB,
        name: str | None = None,
        group: str | None = None,
        priority: int | None = None,
    ) -> None:
        self.duration = max(0.05, float(duration))
        self.color = color
        if name is not None:
            self.name = name
        if group is not None:
            self.group = group
        if priority is not None:
            self.priority = int(priority)
        self.start_at: float | None = None

    def begin(self, now: float) -> None:
        if self.start_at is None:
            self.start_at = float(now)

    def elapsed(self, now: float) -> float:
        if self.start_at is None:
            return 0.0
        return max(0.0, float(now) - self.start_at)

    def finished(self, now: float) -> bool:
        return self.elapsed(now) >= self.duration

    def fade_envelope(self, now: float, attack: float = 0.25, release: float = 0.4) -> float:
        """Fade in at the start and out at the end, for long animations."""
        elapsed = self.elapsed(now)
        remaining = self.duration - elapsed
        return clamp(min(elapsed / max(0.01, attack), remaining / max(0.01, release), 1.0))

    def render(self, now: float) -> list[Pixel]:  # pragma: no cover - interface
        raise NotImplementedError


class Sweep(Animation):
    """A bright green band travelling left to right: success."""

    def __init__(
        self,
        color: RGB = GREEN,
        duration: float = 1.1,
        name: str = "command:ok",
        group: str = "command",
        priority: int = 50,
    ) -> None:
        super().__init__(duration, color, name=name, group=group, priority=priority)

    def render(self, now: float) -> list[Pixel]:
        progress = clamp(self.elapsed(now) / self.duration)
        head = -0.22 + 1.44 * progress
        pixels: list[Pixel] = []
        for index in range(4):
            center = (index + 0.5) / 4.0
            close = 1.0 - abs(center - head) / 0.30
            pixels.append((self.color, smoothstep(0.0, 1.0, close) * 0.95))
        return pixels


class DoubleFlash(Animation):
    """Two red flashes: a long command failed."""

    def __init__(
        self,
        color: RGB = RED,
        bursts: int = 2,
        on: float = 0.24,
        off: float = 0.30,
        soft: float = 0.07,
        duration: float | None = None,
        name: str = "command:failed",
        group: str = "command",
        priority: int = 50,
    ) -> None:
        self.bursts = max(1, int(bursts))
        self.on = max(0.03, float(on))
        self.off = max(0.0, float(off))
        self.soft = max(0.01, float(soft))
        default = self.bursts * self.on + (self.bursts - 1) * self.off
        super().__init__(
            default if duration is None else duration,
            color,
            name=name,
            group=group,
            priority=priority,
        )

    def render(self, now: float) -> list[Pixel]:
        alpha = burst_envelope(
            self.elapsed(now), self.bursts, self.on, self.off, self.soft
        )
        return [(self.color, alpha * 0.95)] * 4


class AlertWave(Animation):
    """A yellow wave followed by a red wave, then the bar resumes.

    Command completion and desktop notifications use this. The keyboard goes
    dark first, a yellow band travels left to right, then the same happens
    with red, and the battery bar resumes when the animation expires.
    """

    exclusive = True

    def __init__(
        self,
        duration: float = 3.2,
        first: RGB = YELLOW,
        second: RGB = RED,
        name: str = "notification",
        group: str = "notification",
        priority: int = 60,
    ) -> None:
        super().__init__(duration, first, name=name, group=group, priority=priority)
        self.first = first
        self.second = second

    def render(self, now: float) -> list[Pixel]:
        progress = clamp(self.elapsed(now) / self.duration)
        half = progress * 2.0
        if half < 1.0:
            color = self.first
            phase = half
        else:
            color = self.second
            phase = half - 1.0
        head = -0.25 + 1.50 * phase
        pixels: list[Pixel] = []
        for index in range(4):
            center = (index + 0.5) / 4.0
            close = 1.0 - abs(center - head) / 0.32
            pixels.append((color, smoothstep(0.0, 1.0, close)))
        return pixels


class Ripple(Animation):
    """One slow green band from the centre to the edges.

    Used when a charge completes at 100%: the two middle zones light first,
    then the wave reaches the two ends and the keyboard settles into its new
    idle colour.
    """

    exclusive = True

    def __init__(
        self,
        color: RGB = CHARGE_GREEN,
        duration: float = 2.4,
        name: str = "charge:full",
        group: str = "charge",
        priority: int = 65,
    ) -> None:
        super().__init__(duration, color, name=name, group=group, priority=priority)

    def render(self, now: float) -> list[Pixel]:
        progress = clamp(self.elapsed(now) / self.duration)
        front = 0.02 + 0.55 * progress
        pixels: list[Pixel] = []
        for index in range(4):
            center = (index + 0.5) / 4.0
            distance = abs(center - 0.5)
            alpha = clamp((front - distance) / 0.16)
            pixels.append((self.color, alpha * (0.95 - 0.25 * progress)))
        return pixels


class DangerBlink(Animation):
    """Slow red bursts: sudo or a directory removal.

    Three bursts by default; face failure uses two. The default duration is
    the complete burst envelope. Callers should not pass a shorter explicit
    duration, or the last burst will be clipped.
    """

    exclusive = True

    def __init__(
        self,
        color: RGB = RED,
        bursts: int = 3,
        # Deliberately slow: a warning you can read, not a strobe. One burst
        # is held for 0.45 s with a 0.40 s gap; the three take 2.15 s.
        on: float = 0.45,
        off: float = 0.40,
        soft: float = 0.10,
        duration: float | None = None,
        name: str = "danger",
        group: str = "danger",
        priority: int = 85,
    ) -> None:
        self.bursts = max(1, int(bursts))
        self.on = max(0.03, float(on))
        self.off = max(0.0, float(off))
        self.soft = max(0.01, float(soft))
        default = self.bursts * self.on + (self.bursts - 1) * self.off
        super().__init__(
            default if duration is None else duration,
            color,
            name=name,
            group=group,
            priority=priority,
        )

    def render(self, now: float) -> list[Pixel]:
        alpha = burst_envelope(
            self.elapsed(now), self.bursts, self.on, self.off, self.soft
        )
        return [(self.color, alpha * 0.95)] * 4


class WeatherFlash(Animation):
    """A brief yellow then white flash before a thunderstorm idle."""

    exclusive = True

    def __init__(
        self,
        duration: float = 1.2,
        name: str = "weather:thunder",
        group: str = "weather",
        # Below the full-charge Ripple (65): the requested single green ripple
        # plays first, then the flash, then the storm tint.
        priority: int = 60,
    ) -> None:
        super().__init__(duration, YELLOW, name=name, group=group, priority=priority)

    def render(self, now: float) -> list[Pixel]:
        progress = clamp(self.elapsed(now) / self.duration)
        if progress < 0.45:
            color = YELLOW
            phase = progress / 0.45
        else:
            color = WHITE
            phase = (progress - 0.45) / 0.55
        alpha = math.sin(math.pi * clamp(phase)) ** 2
        return [(color, alpha * 0.95)] * 4


class DirectionalWave(Animation):
    """A fan, Wi-Fi or charger wave; reverse=True travels right to left.

    The wave is exclusive: the keyboard goes dark first, the band sweeps in
    its direction, and the layers underneath resume when it expires. The
    charger arrives left to right and leaves right to left.
    """

    exclusive = True

    def __init__(
        self,
        color: RGB = PURPLE,
        duration: float = 2.0,
        reverse: bool = False,
        name: str = "fan:left",
        group: str = "fan",
        priority: int = 55,
    ) -> None:
        super().__init__(duration, color, name=name, group=group, priority=priority)
        self.reverse = bool(reverse)

    def render(self, now: float) -> list[Pixel]:
        progress = clamp(self.elapsed(now) / self.duration)
        head = 1.25 - 1.50 * progress if self.reverse else -0.25 + 1.50 * progress
        pixels: list[Pixel] = []
        for index in range(4):
            center = (index + 0.5) / 4.0
            close = 1.0 - abs(center - head) / 0.32
            pixels.append((self.color, smoothstep(0.0, 1.0, close)))
        return pixels


class Pulse(Animation):
    """One quick green pulse when the charger is plugged in."""

    def __init__(
        self,
        color: RGB = POWER_GREEN,
        duration: float = 0.9,
        name: str = "power:plugged",
        group: str = "power",
        priority: int = 40,
    ) -> None:
        super().__init__(duration, color, name=name, group=group, priority=priority)

    def render(self, now: float) -> list[Pixel]:
        phase = clamp(self.elapsed(now) / self.duration)
        alpha = math.sin(math.pi * phase) ** 2
        return [(self.color, alpha * 0.9)] * 4


class VoicePulse(Animation):
    """White breathing while the assistant is listening."""

    def __init__(
        self,
        color: RGB = WHITE,
        duration: float = 30.0,
        period: float = 1.6,
        name: str = "voice:listening",
        priority: int = 30,
    ) -> None:
        super().__init__(duration, color, name=name, group="voice", priority=priority)
        self.period = max(0.2, float(period))

    def render(self, now: float) -> list[Pixel]:
        phase = 0.5 + 0.5 * math.sin(2.0 * math.pi * now / self.period)
        alpha = (0.28 + 0.34 * phase) * self.fade_envelope(now)
        return [(self.color, alpha)] * 4


class Chase(Animation):
    """A band chasing round the four zones (voice thinking, face scanning)."""

    def __init__(
        self,
        color: RGB = PURPLE,
        duration: float = 30.0,
        period: float = 1.2,
        name: str = "voice:thinking",
        priority: int = 30,
        group: str = "voice",
    ) -> None:
        super().__init__(duration, color, name=name, group=group, priority=priority)
        self.period = max(0.2, float(period))

    def render(self, now: float) -> list[Pixel]:
        fade = self.fade_envelope(now)
        head = (self.elapsed(now) / self.period) % 1.0
        pixels: list[Pixel] = []
        for index in range(4):
            center = (index + 0.5) / 4.0
            distance = min(abs(center - head), 1.0 - abs(center - head))
            alpha = smoothstep(0.0, 1.0, 1.0 - distance / 0.34) * 0.82 * fade
            pixels.append((self.color, alpha))
        return pixels


class FaceScan(Chase):
    """A white chase across the zones while Howdy looks for a face."""

    exclusive = True

    def __init__(
        self,
        color: RGB = WHITE,
        duration: float = 12.0,
        period: float = 0.9,
        name: str = "face:scanning",
        group: str = "face",
        priority: int = 78,
    ) -> None:
        super().__init__(
            color=color,
            duration=duration,
            period=period,
            name=name,
            priority=priority,
            group=group,
        )


class Wave(Animation):
    """A soft blue-violet wave while the assistant is speaking.

    The wave is exclusive: it hides the battery bar while the assistant
    speaks, and the bar comes back when ``voice idle`` clears the state.
    """

    exclusive = True

    def __init__(
        self,
        color: RGB = SPEAKING,
        duration: float = 30.0,
        period: float = 1.9,
        name: str = "voice:speaking",
        priority: int = 30,
        group: str = "voice",
    ) -> None:
        super().__init__(duration, color, name=name, group=group, priority=priority)
        self.period = max(0.2, float(period))

    def render(self, now: float) -> list[Pixel]:
        fade = self.fade_envelope(now)
        phase = self.elapsed(now) / self.period
        pixels: list[Pixel] = []
        for index in range(4):
            level = 0.5 + 0.5 * math.sin(2.0 * math.pi * phase - index * 0.95)
            pixels.append((self.color, (0.36 + 0.64 * level) * fade))
        return pixels


class AnimationManager:
    """One visible animation, a priority queue, and temporary lifetimes."""

    def __init__(
        self,
        max_queue: int = 8,
        min_gap: float = 0.8,
        log: Callable[[str], None] | None = None,
    ) -> None:
        self.max_queue = max(1, int(max_queue))
        self.min_gap = max(0.0, float(min_gap))
        self.log = log or (lambda message: None)
        self.current: Animation | None = None
        self.queue: list[tuple[Animation, float]] = []
        self._last: dict[str, float] = {}
        self._stale_after = 8.0

    @property
    def active(self) -> str:
        return self.current.name if self.current is not None else ""

    @property
    def exclusive(self) -> bool:
        """Whether the visible animation hides the layers underneath."""
        return self.current is not None and self.current.exclusive

    @property
    def queue_len(self) -> int:
        return len(self.queue)

    def submit(
        self,
        animation: Animation,
        now: float,
        key: str | None = None,
        gap: float = 0.0,
        replace_group: bool = False,
    ) -> str:
        now = float(now)
        if key:
            last = self._last.get(key)
            wait = max(self.min_gap, float(gap))
            if last is not None and now - last < wait:
                return f"throttled {animation.name}"
            self._last[key] = now

        if replace_group:
            if self.current is not None and self.current.group == animation.group:
                self.current = None
            self.queue = [
                item for item in self.queue if item[0].group != animation.group
            ]

        if self.current is None:
            self.current = animation
            animation.begin(now)
            return f"showing {animation.name}"

        if replace_group and self.current.group == animation.group:
            self.current = animation
            animation.begin(now)
            return f"showing {animation.name}"

        if animation.priority > self.current.priority:
            dropped = self.current.name
            self.current = animation
            animation.begin(now)
            return f"showing {animation.name} (preempted {dropped})"

        self.queue.append((animation, now))
        self.queue.sort(key=lambda item: (-item[0].priority, item[1]))
        while len(self.queue) > self.max_queue:
            dropped_animation, _ = self.queue.pop()
            if dropped_animation is animation:
                return f"queue full, dropped {animation.name}"
        position = next(
            index for index, item in enumerate(self.queue) if item[0] is animation
        ) + 1
        return f"queued {animation.name} ({position} of {len(self.queue)})"

    def update(self, now: float) -> None:
        now = float(now)
        if self.current is not None and self.current.finished(now):
            self.current = None
        while self.current is None and self.queue:
            animation, at = self.queue.pop(0)
            if now - at > self._stale_after:
                continue
            self.current = animation
            animation.begin(now)

    def render(self, now: float) -> tuple[list[Pixel], str]:
        self.update(now)
        if self.current is None:
            return list(EMPTY), ""
        pixels = self.current.render(now)
        return pixels, self.current.name

    def cancel_group(self, group: str) -> bool:
        removed = False
        if self.current is not None and self.current.group == group:
            self.current = None
            removed = True
        kept: list[tuple[Animation, float]] = []
        for animation, at in self.queue:
            if animation.group == group:
                removed = True
            else:
                kept.append((animation, at))
        self.queue = kept
        return removed

    def clear(self) -> None:
        self.current = None
        self.queue.clear()
