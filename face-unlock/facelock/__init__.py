"""face-unlock — Windows Hello style face authentication for this laptop.

Howdy is the engine (a PAM module); this project is the part Howdy does not
ship: an audit of what this specific machine can actually do, a reproducible
install for Ubuntu 26.04 / Python 3.14 where Howdy is not packaged, and
reversible PAM wiring that cannot silently lock you out.
"""

__version__ = "0.1.0"
PROJECT = "face-unlock"
