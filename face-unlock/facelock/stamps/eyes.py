"""eyes — do not authenticate while the user's eyes are closed.

Installed into Howdy's rubberstamps directory, where Howdy loads any module
whose class name matches the file name. This runs *after* a face has already
been matched, so it is a liveness gate rather than a second recognition pass.

Howdy's own pose model has 5 landmarks (eye corners, nose, mouth), which say
nothing about eyelids. This stamp therefore loads dlib's 68-point predictor and
uses the eye aspect ratio — the vertical opening of the eye divided by its
width — which drops sharply when the eye closes.

A closed-eye frame is not enough to fail: the face has to hold its eyes open
for `min_frames` consecutive frames before authentication continues. Anything
else (timeout, no face, model missing) ends in the password prompt, never in an
unlock.

Careful with Howdy's rule tokens, they read backwards: in `nod.py` and
`hotkey.py` the token `failsafe` makes a stamp *deny* when it cannot confirm,
and `faildeadly` makes it *allow* on timeout. This stamp follows that same
convention (it returns `not failsafe`), so the rule must say `failsafe`.
"""

import time

from rubberstamps import RubberStamp

MODEL = "/usr/share/dlib-data/shape_predictor_68_face_landmarks.dat"


def _distance(a, b):
    dx = a.x - b.x
    dy = a.y - b.y
    return (dx * dx + dy * dy) ** 0.5


def _ear(shape, start):
    """Eye aspect ratio for the 6 landmark points starting at `start`."""
    points = [shape.part(start + i) for i in range(6)]
    horizontal = _distance(points[0], points[3])
    vertical = _distance(points[1], points[5]) + _distance(points[2], points[4])
    if horizontal < 1:
        return 0.0
    return vertical / (2.0 * horizontal)


class eyes(RubberStamp):
    def declare_config(self):
        """Defaults; override any of them in the rule on the stamp_rules line."""
        self.options["ear_threshold"] = 0.20
        self.options["min_frames"] = 3

    def run(self):
        # An exception here would make Howdy skip the stamp and authenticate,
        # so every failure path is caught and turned into a denial.
        try:
            return self._run()
        except Exception as error:  # noqa: BLE001 - must never escape
            print("eyes stamp failed: {}".format(error))
            return not self.options["failsafe"]

    def _run(self):
        import dlib

        predictor = dlib.shape_predictor(MODEL)
        threshold = float(self.options["ear_threshold"])
        needed = max(1, int(self.options["min_frames"]))

        open_frames = 0
        start = time.monotonic()

        while time.monotonic() - start < self.options["timeout"]:
            # Howdy returns (colour frame, grayscale frame); there is no success
            # flag, and the colour frame is a numpy array, so never test it for
            # truthiness.
            _colour, gray = self.video_capture.read_frame()
            if gray is None or getattr(gray, "size", 0) == 0:
                continue

            frame = self.clahe.apply(gray)
            faces = self.face_detector(frame, 1)

            if len(faces) != 1:
                open_frames = 0
                continue

            shape = predictor(frame, faces[0])
            # The lower of the two eyes: a wink is not a liveness signal.
            ratio = min(_ear(shape, 36), _ear(shape, 42))

            if ratio < threshold:
                open_frames = 0
                if self.config.getboolean("debug", "verbose_stamps", fallback=False):
                    print("eyes stamp: closed (ear {:.3f})".format(ratio))
                continue

            open_frames += 1
            if open_frames >= needed:
                return True

        # Timed out without seeing open eyes.
        return not self.options["failsafe"]
