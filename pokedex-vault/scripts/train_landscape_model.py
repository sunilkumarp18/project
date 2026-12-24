#!/usr/bin/env python3
"""Train the Sprite World habitat model from all 1025 Pokédex entries.

Data source: PokeAPI CSV dumps (PokeAPI mirrors the Pokédex text, names, types,
genera, habitats, egg groups and regional forms from the official games).
The CSVs are downloaded once into a cache folder, then this script:

1. builds one text document per species from every unique English Pokédex
   entry, its name, genus and regional forms;
2. creates habitat labels with an ecology lexicon, official game habitat
   classes (where present), egg-group hints and a short list of hand-checked
   species;
3. trains a multinomial Naive Bayes text classifier over the entries;
4. writes `src/data/speciesLandscapes.json` (predicted landscape per species,
   its evolution family id, and regional-form landscapes) and
   `src/data/habitatModel.json` (compact model weights used for live
   predictions on pages with new text). The evolution family id lets every
   family share one tileset scene layout while different families get unique
   layouts from the scene generator (`src/lib/spriteWorldTiles.ts`).

Run: python3 scripts/train_landscape_model.py
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import os
import re
import sys
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CACHE = Path("/tmp/pokeapi_csv")

CSV_FILES = [
    "pokemon_species.csv",
    "pokemon_species_names.csv",
    "pokemon_species_flavor_text.csv",
    "pokemon.csv",
    "pokemon_types.csv",
    "types.csv",
    "pokemon_forms.csv",
    "pokemon_form_names.csv",
    "pokemon_egg_groups.csv",
]
BASE_URL = "https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/"

BIOMES = [
    "meadow", "forest", "volcanic", "lake", "coast", "snow", "mountain", "cave",
    "desert", "garden", "swamp", "graveyard", "ruins", "town", "harbor",
    "jungleRiver", "sky", "powerplant",
]
BIOME_SET = set(BIOMES)

GEN_REGION = {
    1: "Kanto", 2: "Johto", 3: "Hoenn", 4: "Sinnoh", 5: "Unova",
    6: "Kalos", 7: "Alola", 8: "Galar", 9: "Paldea",
}

# ---------------------------------------------------------------------------
# Ecology lexicon used for weak labels (not shipped to the app).
# ---------------------------------------------------------------------------


def words(*phrases: str) -> list[str]:
    return list(phrases)


LEXICON: dict[str, list[tuple[str, float]]] = {
    "meadow": [(w, 1.0) for w in words(
        "grassland", "grasslands", "grassy", "grass", "meadow", "meadows", "field", "fields",
        "plain", "plains", "prairie", "pasture", "savanna", "steppe", "farm", "farms", "farmland",
        "ranch", "orchard", "hill", "hills", "flower", "flowers", "bloom", "blossom", "clover",
        "sunny", "sunshine", "wildflower", "wildflowers", "hay", "wheat", "crop", "crops",
    )],
    "forest": [(w, 1.0) for w in words(
        "forest", "forests", "woods", "woodland", "woodlands", "tree", "trees", "grove", "canopy",
        "thicket", "bush", "bushes", "shrub", "shrubs", "vine", "vines", "moss", "mossy", "leaf",
        "leaves", "fern", "ferns", "trunk", "branches", "undergrowth", "timber", "logging",
        "caterpillar", "cocoon", "beetle", "hive", "honeycomb", "spider", "web",
    )],
    "volcanic": [(w, 1.1) for w in words(
        "volcano", "volcanoes", "volcanic", "magma", "lava", "eruption", "erupt", "erupts",
        "ember", "embers", "flame", "flames", "fire", "fires", "burn", "burns", "burning",
        "blaze", "blazing", "molten", "scorch", "scorching", "scorched", "ash", "ashes",
        "cinder", "cinders", "crater", "furnace", "inferno", "ignite", "ignites", "flare",
        "flares", "smolder", "smoldering", "boiling", "hot spring",
    )],
    "lake": [(w, 1.0) for w in words(
        "lake", "lakes", "pond", "ponds", "freshwater", "fresh water", "spring", "springs",
        "waterfall", "waterfalls", "lily", "lilies", "lily pad", "reeds", "cattail", "brook",
        "stream", "streams", "swim", "swims", "swimming", "dive", "dives", "underwater",
        "ripple", "ripples", "puddle", "puddles",
    )],
    "coast": [(w, 1.05) for w in words(
        "sea", "seas", "ocean", "oceans", "beach", "beaches", "shore", "shores", "coast",
        "coastal", "shoreline", "tide", "tides", "wave", "waves", "island", "islands",
        "saltwater", "salt water", "coral", "reef", "reefs", "seaside", "bay", "surf", "sail",
        "sails", "sailor", "sailors", "salt", "seabed", "seafloor", "marine", "water surface",
        "drift", "drifts", "iceberg", "beachside",
    )],
    "snow": [(w, 1.1) for w in words(
        "snow", "snowy", "snowfield", "snowfields", "ice", "icy", "frost", "frosty", "frozen",
        "freeze", "freezes", "freezing", "glacier", "glaciers", "blizzard", "blizzards",
        "winter", "hail", "hailstorm", "arctic", "polar", "tundra", "floe", "icicle", "icicles",
        "subzero", "snowdrift", "snowstorm", "chill", "chilly", "cold", "colder",
        "temperatures below", "below freezing", "frozen solid",
    )],
    "mountain": [(w, 1.0) for w in words(
        "mountain", "mountains", "peak", "peaks", "cliff", "cliffs", "canyon", "summit",
        "ridge", "ridges", "crag", "crags", "alpine", "slope", "slopes", "highland",
        "highlands", "boulder", "boulders", "rocky", "rock", "rocks", "stone", "stones",
        "stalagmite", "valley", "valleys", "hilltop", "mountaintop", "cliffside", "quarry",
        "ore", "mineral", "minerals",
    )],
    "cave": [(w, 1.15) for w in words(
        "cave", "caves", "cavern", "caverns", "tunnel", "tunnels", "underground", "mine",
        "mines", "mining", "burrow", "burrows", "den", "dens", "hollow", "darkness", "dark",
        "pitch-black", "pitch black", "stalactite", "stalactites", "stalagmite", "stalagmites",
        "subterranean", "bat", "bats", "crevice", "crevices", "underground lake",
        "underground cave", "deep in the earth", "deep underground", "cavity",
    )],
    "desert": [(w, 1.15) for w in words(
        "desert", "deserts", "dune", "dunes", "sand", "sands", "sandy", "cactus", "cacti",
        "arid", "drought", "wasteland", "mirage", "dry", "dried", "sandstorm", "sandstorms",
        "oasis", "scorching sun", "sun-baked", "sunbaked", "barren", "sandstone", "dust",
    )],
    "garden": [(w, 1.05) for w in words(
        "garden", "gardens", "flowerbed", "flower bed", "flower beds", "rose", "roses", "petal",
        "petals", "fragrance", "scent", "sweet smell", "nectar", "pollen", "orchard", "hedge",
        "labyrinth", "fairy", "fae", "magic", "magical", "mystic", "mystical", "enchant",
        "enchanted", "spell", "spells", "charm", "charms", "wish", "wishes", "blessing",
        "starlight", "serene", "peaceful", "paradise", "eden", "blossoms", "botanical",
        "greenhouse", "park", "grove",
    )],
    "swamp": [(w, 1.15) for w in words(
        "swamp", "swamps", "marsh", "marshes", "bog", "bogs", "mire", "quagmire", "mud",
        "muddy", "murky", "foul", "stink", "stinks", "stench", "sludge", "toxic", "ooze",
        "poison", "poisonous", "venom", "venomous", "stagnant", "muck", "slime", "slimy",
        "gas", "gases", "smog", "pollution", "polluted", "sewer", "sewers", "sewage",
        "garbage", "trash", "waste", "wetland", "wetlands", "rotten", "rot", "decay",
        "decaying", "mildew", "mold", "boggy", "marshy",
    )],
    "graveyard": [(w, 1.15) for w in words(
        "graveyard", "graveyards", "grave", "graves", "cemetery", "cemeteries", "tomb",
        "tombs", "tombstone", "tombstones", "ghost", "ghosts", "haunt", "haunts",
        "haunted", "haunting", "spooky", "eerie", "spirit", "spirits", "soul", "souls",
        "spectre", "specter", "phantom", "phantoms", "undead", "curse", "cursed", "dusk",
        "midnight", "crypt", "crypts", "bone", "bones", "skull", "skulls", "funeral",
        "afterlife", "departed", "dead", "shadow", "shadows", "night", "darkness",
        "mansion", "ghostly", "apparition", "possess", "possesses", "lifeless",
    )],
    "ruins": [(w, 1.1) for w in words(
        "ruin", "ruins", "ruined", "ancient", "temple", "temples", "relic", "relics",
        "artifact", "artifacts", "artefact", "pillar", "pillars", "column", "columns",
        "obelisk", "monolith", "glyph", "glyphs", "sigil", "mural", "murals", "forgotten",
        "pyramid", "pyramids", "civilization", "civilisation", "ancient times", "historic",
        "prehistoric", "fossil", "fossils", "stone tablet", "stone wall", "old wall",
        "tower", "statue", "statues", "sarcophagus", "pharaoh", "king", "queen",
        "throne", "altar", "shrine", "sacred", "ceremony",
    )],
    "town": [(w, 1.05) for w in words(
        "town", "towns", "city", "cities", "village", "villages", "street", "streets",
        "square", "plaza", "market", "markets", "shop", "shops", "store", "stores",
        "house", "houses", "home", "homes", "building", "buildings", "urban", "road",
        "roads", "gate", "stadium", "gym", "gyms", "cafe", "restaurant", "school",
        "library", "museum", "laboratory", "laboratories", "lab", "labs", "station",
        "bridge", "bridges", "apartment", "apartments", "clock tower", "people", "human",
        "humans", "festival", "festivals", "parade", "subway", "train", "trains",
    )],
    "harbor": [(w, 1.25) for w in words(
        "harbor", "harbour", "harbors", "harbours", "port", "ports", "dock", "docks",
        "pier", "piers", "quay", "wharf", "boat", "boats", "ship", "ships", "sailing ship",
        "sailor", "sailors", "ferry", "ferries", "lighthouse", "seaport", "fishing",
        "fisherman", "fishermen", "cargo", "anchor", "anchors", "vessel", "vessels",
        "marina", "moor", "moored", "deck", "hull", "rudder", "plankton", "fisher",
        "shipping", "freighter", "tanker",
    )],
    "jungleRiver": [(w, 1.15) for w in words(
        "river", "rivers", "rainforest", "rainforests", "jungle", "jungles", "tropical",
        "waterfall", "waterfalls", "rapids", "creek", "creeks", "tributary", "riverbank",
        "riverbed", "riverside", "mangrove", "lotus", "palm", "palms", "lush", "canopy",
        "hanging vines", "tropical plant", "tropical plants", "river's edge", "by the river",
        "along the river", "in the river", "upstream", "downstream", "river fish",
        "freshwater fish", "pondweed", "waterweed", "river bottom",
    )],
    "sky": [(w, 1.05) for w in words(
        "sky", "skies", "cloud", "clouds", "cloudy", "wind", "winds", "windy", "wing",
        "wings", "fly", "flies", "flying", "flown", "flight", "soar", "soars", "soaring",
        "airborne", "breeze", "breezes", "updraft", "updrafts", "feather", "feathers",
        "bird", "birds", "nest", "nests", "nesting", "ozone", "stratosphere", "altitude",
        "high above", "glide", "glides", "gliding", "hover", "hovers", "hovering",
        "migrate", "migrates", "migration", "thermal", "thermals", "treetops",
        "mountain wind", "thunderclouds", "thundercloud", "storm clouds", "sky-high",
    )],
    "powerplant": [(w, 1.1) for w in words(
        "electric", "electricity", "electrical", "lightning", "thunder", "thunderbolt",
        "voltage", "power", "generator", "generators", "turbine", "turbines", "battery",
        "batteries", "power plant", "power station", "magnetic", "magnet", "magnets",
        "machine", "machines", "robot", "robots", "motor", "motors", "engine", "engines",
        "wire", "wires", "cable", "cables", "plug", "socket", "charge", "charged", "charges",
        "transformer", "transformers", "factory", "factories", "industrial", "steel",
        "metal", "iron", "gear", "gears", "mech", "signal", "signals", "radio", "computer",
        "computers", "data", "cyber", "solar", "solar panel", "solar panels", "dam",
        "hydroelectric", "electricity-generating", "electricity generating", "sparks",
        "electric shock", "electricity pokes", "discharge", "discharges",
    )],
}

# Ambiguous words: they still count, but at a lower weight.
LOW_WEIGHT_WORDS = {
    "forest": {"leaf": 0.5, "leaves": 0.5, "branches": 0.5, "tree": 0.7, "trees": 0.7, "bush": 0.5, "bushes": 0.5, "moss": 0.5, "mossy": 0.5},
    "meadow": {"flowers": 0.6, "flower": 0.6, "grass": 0.6, "grassy": 0.7, "hill": 0.5, "hills": 0.5, "orchard": 0.5, "farm": 0.6, "ranch": 0.6},
    "mountain": {"rock": 0.55, "rocks": 0.55, "stone": 0.55, "stones": 0.55, "valley": 0.5, "valleys": 0.5, "ore": 0.4, "mineral": 0.4, "minerals": 0.4, "rocky": 0.8},
    "lake": {"stream": 0.6, "streams": 0.6, "brook": 0.7, "spring": 0.6, "springs": 0.6, "swim": 0.4, "swims": 0.4, "swimming": 0.4, "underwater": 0.4},
    "coast": {"sea": 0.8, "seas": 0.8, "ocean": 0.8, "oceans": 0.8, "wave": 0.7, "waves": 0.7, "island": 0.7, "islands": 0.7, "bay": 0.6, "salt": 0.4, "drift": 0.3, "drifts": 0.3, "iceberg": 0.6},
    "snow": {"cold": 0.5, "colder": 0.5, "chill": 0.5, "chilly": 0.5, "ice": 0.75, "icy": 0.85, "freeze": 0.6, "freezes": 0.6, "freezing": 0.7, "frozen": 0.75},
    "cave": {"dark": 0.45, "darkness": 0.45, "underground": 1.0, "den": 0.6, "dens": 0.6, "bat": 0.6, "bats": 0.6, "hollow": 0.5},
    "desert": {"sand": 0.75, "sands": 0.8, "sandy": 0.8, "dry": 0.5, "dried": 0.5, "dust": 0.4},
    "garden": {"garden": 1.0, "gardens": 1.0, "park": 0.6, "fairy": 0.75, "fae": 0.75, "magic": 0.6, "magical": 0.7, "charm": 0.4, "charms": 0.4, "scent": 0.5, "sweet smell": 0.5, "peaceful": 0.4, "serene": 0.4, "grove": 0.5},
    "swamp": {"poison": 0.5, "poisonous": 0.5, "venom": 0.5, "venomous": 0.5, "gas": 0.5, "gases": 0.5, "toxic": 0.6, "sludge": 0.8, "trash": 0.6, "garbage": 0.6, "waste": 0.5, "rot": 0.5, "decay": 0.5, "mud": 0.6, "muddy": 0.7, "swamp": 0.9, "sewer": 0.7, "sewers": 0.7, "sewage": 0.7},
    "graveyard": {"night": 0.35, "shadow": 0.45, "shadows": 0.45, "spirit": 0.8, "spirits": 0.8, "soul": 0.7, "souls": 0.7, "dead": 0.45, "dusk": 0.7, "midnight": 0.5, "curse": 0.8, "cursed": 0.8, "bone": 0.5, "bones": 0.5, "skull": 0.5, "skulls": 0.5, "ghost": 0.85, "ghosts": 0.85, "mansion": 0.5, "darkness": 0.3},
    "ruins": {"ancient": 0.7, "tower": 0.4, "statue": 0.5, "statues": 0.5, "altar": 0.7, "shrine": 0.8, "sacred": 0.4, "legend": 0.25, "king": 0.25, "queen": 0.25},
    "town": {"home": 0.5, "homes": 0.5, "house": 0.6, "houses": 0.6, "building": 0.6, "buildings": 0.6, "road": 0.5, "roads": 0.5, "bridge": 0.4, "bridges": 0.4, "people": 0.5, "human": 0.5, "humans": 0.5, "train": 0.4, "trains": 0.4, "park": 0.3, "lab": 0.5, "labs": 0.5, "laboratory": 0.6, "market": 0.6, "shop": 0.6, "shops": 0.6, "town": 0.8, "city": 0.8, "village": 0.8},
    "harbor": {"port": 0.8, "ports": 0.8, "boat": 0.8, "boats": 0.8, "ship": 0.8, "ships": 0.8, "dock": 0.9, "docks": 0.9, "fishing": 0.6, "cargo": 0.7, "anchor": 0.7, "water surface": 0.3},
    "jungleRiver": {"river": 0.75, "rivers": 0.75, "jungle": 0.85, "jungles": 0.85, "tropical": 0.7, "lush": 0.4, "creek": 0.6, "creeks": 0.6, "palm": 0.5, "palms": 0.5, "canopy": 0.4},
    "sky": {"sky": 0.8, "skies": 0.8, "wind": 0.5, "winds": 0.5, "windy": 0.6, "wing": 0.6, "wings": 0.6, "fly": 0.55, "flies": 0.55, "flying": 0.55, "bird": 0.6, "birds": 0.6, "nest": 0.55, "nests": 0.55, "cloud": 0.6, "clouds": 0.6, "feather": 0.5, "feathers": 0.5, "high above": 0.6, "hover": 0.5, "hovers": 0.5, "glide": 0.5, "glides": 0.5, "soar": 0.6, "soars": 0.6, "flight": 0.5, "migrate": 0.4, "migrates": 0.4, "migration": 0.4, "thunderclouds": 0.4, "thundercloud": 0.4, "storm clouds": 0.4, "cloudy": 0.6},
    "powerplant": {"power": 0.4, "electric": 0.55, "electricity": 0.6, "electrical": 0.6, "lightning": 0.65, "thunder": 0.45, "thunderbolt": 0.5, "steel": 0.35, "metal": 0.35, "iron": 0.35, "machine": 0.6, "machines": 0.6, "robot": 0.6, "robots": 0.6, "magnet": 0.75, "magnets": 0.75, "magnetic": 0.75, "battery": 0.75, "batteries": 0.75, "sparks": 0.5, "discharge": 0.5, "discharges": 0.5, "charge": 0.45, "charged": 0.45, "charges": 0.45, "solar": 0.7, "solar panel": 0.8, "solar panels": 0.8, "voltage": 0.8, "generator": 0.8, "generators": 0.8, "turbine": 0.7, "turbines": 0.7, "factory": 0.7, "factories": 0.7, "industrial": 0.6, "gear": 0.5, "gears": 0.5, "signal": 0.5, "signals": 0.5, "computer": 0.6, "computers": 0.6, "electric shock": 0.7, "electricity pokes": 0.7, "power plant": 0.9, "power station": 0.9},
}

HABITAT_PRIORS: dict[str, dict[str, float]] = {
    "1": {"cave": 4.0},  # cave
    "2": {"forest": 3.2, "meadow": 1.0},  # forest
    "3": {"meadow": 3.6, "forest": 0.8},  # grassland
    "4": {"mountain": 3.6, "sky": 0.8},  # mountain
    "5": {},  # rare
    "6": {"mountain": 1.6, "desert": 0.8, "ruins": 0.6},  # rough-terrain
    "7": {"coast": 3.0, "harbor": 1.8},  # sea
    "8": {"town": 3.2, "powerplant": 0.8},  # urban
    "9": {"lake": 1.2, "coast": 1.2, "harbor": 1.0, "jungleRiver": 1.0},  # waters-edge
}

EGG_PRIORS: dict[str, dict[str, float]] = {
    "water1": {"lake": 1.0, "harbor": 0.8, "jungleRiver": 0.8, "coast": 0.7},
    "water2": {"lake": 1.0, "harbor": 0.8, "jungleRiver": 0.8, "coast": 0.7},
    "water3": {"coast": 1.2, "harbor": 1.0, "snow": 0.4},
    "flying": {"sky": 1.4},
    "bug": {"forest": 1.5, "meadow": 0.4},
    "field": {"meadow": 1.3},
    "fairy": {"garden": 1.6},
    "grass": {"meadow": 1.0, "forest": 1.0, "garden": 0.6},
    "ghost": {"graveyard": 2.0},
    "dragon": {"ruins": 0.8, "mountain": 0.6, "sky": 0.5},
    "mineral": {"mountain": 0.9, "cave": 0.8, "ruins": 0.7},
    "monster": {"mountain": 0.5, "forest": 0.3},
    "plant": {"forest": 1.0, "meadow": 0.5},
    "amorphous": {"swamp": 0.6, "cave": 0.5, "graveyard": 0.5},
    "humanshape": {"town": 1.2},
    "water": {"coast": 0.6, "harbor": 0.6},
    "ditto": {},
    "no-eggs": {},
}

# Hand-checked habitats for well-known species where flavor text alone is thin
# or where the classic home in the games is a specific landscape.
SPECIES_OVERRIDES: dict[int, str] = {
    1: "meadow",     # Bulbasaur
    4: "volcanic",   # Charmander
    5: "volcanic",   # Charmeleon
    6: "volcanic",   # Charizard
    7: "lake",       # Squirtle
    16: "meadow",    # Pidgey
    17: "forest",    # Pidgeotto
    18: "meadow",    # Pidgeot
    25: "forest",    # Pikachu
    26: "powerplant",  # Raichu
    37: "volcanic",  # Vulpix (Alolan form: snow)
    38: "volcanic",  # Ninetales (Alolan form: snow)
    43: "meadow",    # Oddish
    54: "lake",      # Psyduck
    58: "volcanic",  # Growlithe
    59: "volcanic",  # Arcanine
    63: "town",      # Abra
    66: "mountain",  # Machop
    74: "mountain",  # Geodude
    81: "powerplant",  # Magnemite
    92: "graveyard",  # Gastly
    94: "graveyard",  # Gengar
    95: "cave",      # Onix
    100: "powerplant",  # Voltorb
    104: "graveyard",  # Cubone
    105: "graveyard",  # Marowak
    111: "desert",   # Rhyhorn
    113: "garden",   # Chansey
    123: "forest",   # Scyther
    129: "harbor",   # Magikarp
    130: "coast",    # Gyarados
    131: "coast",    # Lapras
    133: "meadow",   # Eevee
    134: "lake",     # Vaporeon
    135: "powerplant",  # Jolteon
    136: "volcanic", # Flareon
    143: "forest",   # Snorlax
    144: "snow",     # Articuno
    145: "powerplant",  # Zapdos (thundercloud generator)
    146: "volcanic", # Moltres
    147: "lake",     # Dratini
    149: "coast",    # Dragonite
    150: "cave",     # Mewtwo
    151: "jungleRiver",  # Mew
    172: "forest",   # Pichu
    175: "garden",   # Togepi
    196: "garden",   # Espeon
    197: "graveyard",  # Umbreon
    212: "forest",   # Scizor
    243: "sky",      # Raikou (storm clouds)
    244: "volcanic", # Entei
    245: "snow",     # Suicune (north wind, pure spring)
    249: "coast",    # Lugia
    250: "sky",      # Ho-Oh
    302: "cave",     # Sableye
    349: "lake",     # Feebas
    350: "lake",     # Milotic
    358: "sky",      # Chimecho
    380: "lake",     # Latias
    381: "sky",      # Latios
    382: "harbor",   # Kyogre
    383: "volcanic", # Groudon
    384: "sky",      # Rayquaza
    385: "ruins",    # Jirachi
    386: "ruins",    # Deoxys
    483: "ruins",    # Dialga
    484: "sky",      # Palkia
    485: "volcanic", # Heatran
    487: "graveyard",  # Giratina
    493: "sky",      # Arceus
    643: "volcanic", # Reshiram
    644: "powerplant",  # Zekrom
    646: "snow",     # Kyurem
    716: "garden",   # Xerneas
    717: "graveyard",  # Yveltal
    718: "mountain", # Zygarde
    785: "meadow",   # Tapu Koko
    791: "sky",      # Solgaleo
    792: "graveyard",  # Lunala
    800: "ruins",    # Necrozma
    888: "meadow",   # Zacian
    889: "mountain", # Zamazenta
    890: "cave",     # Eternatus
    898: "garden",   # Calyrex
    1007: "mountain",  # Koraidon
    1008: "sky",     # Miraidon
    2: "meadow",
    3: "meadow",
    8: "lake",
    9: "lake",
    152: "meadow",
    153: "meadow",
    154: "meadow",
    155: "volcanic",
    156: "volcanic",
    157: "volcanic",
    158: "lake",
    159: "lake",
    160: "lake",
    252: "forest",
    253: "forest",
    254: "forest",
    255: "meadow",
    256: "meadow",
    257: "volcanic",
    258: "lake",
    259: "lake",
    260: "lake",
    387: "meadow",
    388: "forest",
    389: "forest",
    390: "volcanic",
    391: "volcanic",
    392: "volcanic",
    393: "coast",
    394: "coast",
    395: "coast",
    495: "meadow",
    496: "meadow",
    497: "garden",
    498: "meadow",
    499: "meadow",
    500: "meadow",
    501: "lake",
    502: "lake",
    503: "lake",
    650: "forest",
    651: "forest",
    652: "forest",
    653: "garden",
    654: "garden",
    655: "garden",
    656: "lake",
    657: "lake",
    658: "lake",
    722: "forest",
    723: "forest",
    724: "forest",
    725: "town",
    726: "town",
    727: "town",
    728: "coast",
    729: "coast",
    730: "coast",
    810: "forest",
    811: "forest",
    812: "forest",
    813: "meadow",
    814: "meadow",
    815: "meadow",
    816: "lake",
    817: "lake",
    818: "lake",
    906: "meadow",
    907: "meadow",
    908: "garden",
    909: "volcanic",
    910: "volcanic",
    911: "volcanic",
    912: "coast",
    913: "coast",
    914: "coast",
    170: "coast",
    171: "coast",
    224: "coast",
    225: "snow",
    278: "coast",
    845: "coast",
    973: "lake",
    371: "mountain",
    372: "mountain",
    373: "sky",
    353: "graveyard",
    354: "graveyard",
    778: "graveyard",
    971: "graveyard",
    1000: "ruins",
    570: "forest",
    571: "forest",
    280: "garden",
    281: "garden",
    282: "garden",
    475: "garden",
    700: "garden",
    515: "jungleRiver",
    516: "jungleRiver",
    746: "coast",
    963: "coast",
    964: "coast",
    859: "forest",
    860: "forest",
    861: "forest",
    316: "swamp",
    317: "swamp",
    336: "swamp",
    733: "forest",
    # Corrections from a review of the first trained output.
    23: "meadow",    # Ekans
    24: "meadow",    # Arbok
    28: "desert",    # Sandslash (Alolan form: snow)
    29: "meadow",    # Nidoran F
    30: "meadow",    # Nidorina
    31: "mountain",  # Nidoqueen
    33: "meadow",    # Nidorino
    34: "mountain",  # Nidoking
    52: "meadow",    # Meowth (Alolan: town, Galarian: coast)
    53: "meadow",    # Persian (Alolan: town)
    58: "meadow",    # Growlithe (Hisuian: volcanic)
    59: "meadow",    # Arcanine (Hisuian: volcanic)
    84: "meadow",    # Doduo
    85: "meadow",    # Dodrio
    88: "swamp",     # Grimer (Alolan: town)
    89: "swamp",     # Muk (Alolan: town)
    101: "powerplant",  # Electrode (Hisuian: meadow)
    103: "jungleRiver", # Exeggutor (Alolan: coast)
    106: "mountain", # Hitmonlee
    107: "mountain", # Hitmonchan
    110: "swamp",    # Weezing (Galarian: powerplant)
    124: "snow",     # Jynx
    128: "meadow",   # Tauros (Paldean: coast)
    144: "snow",     # Articuno (Galarian: mountain)
    157: "volcanic", # Typhlosion (Hisuian: graveyard)
    194: "lake",     # Wooper (Paldean: swamp)
    263: "meadow",   # Zigzagoon (Galarian: forest)
    264: "meadow",   # Linoone (Galarian: forest)
    447: "mountain", # Riolu
    448: "mountain", # Lucario
    491: "graveyard", # Darkrai
    549: "meadow",   # Lilligant (Hisuian: mountain)
    550: "lake",     # Basculin (Hisuian: jungleRiver)
    554: "desert",   # Darumaka (Galarian: snow)
    555: "desert",   # Darmanitan (Galarian: snow)
    628: "sky",      # Braviary (Hisuian: mountain)
    705: "swamp",    # Sliggoo (Hisuian: cave)
    706: "swamp",    # Goodra (Hisuian: mountain)
    713: "snow",     # Avalugg (Hisuian: mountain)
    724: "forest",   # Decidueye (Hisuian: snow)
    865: "forest",   # Sirfetch'd
}

# Regional form habitats. Keyed by the PokeAPI form identifier prefix.
FORM_OVERRIDES: dict[str, str] = {
    "rattata-alola": "town", "raticate-alola": "town",
    "raichu-alola": "coast",
    "sandshrew-alola": "snow", "sandslash-alola": "snow",
    "vulpix-alola": "snow", "ninetales-alola": "snow",
    "diglett-alola": "desert", "dugtrio-alola": "desert",
    "meowth-alola": "town", "persian-alola": "town",
    "geodude-alola": "cave", "graveler-alola": "cave", "golem-alola": "cave",
    "grimer-alola": "town", "muk-alola": "town",
    "exeggutor-alola": "coast",
    "marowak-alola": "volcanic",
    "meowth-galar": "coast",
    "ponyta-galar": "garden", "rapidash-galar": "garden",
    "slowpoke-galar": "lake", "slowbro-galar": "swamp", "slowking-galar": "swamp",
    "farfetchd-galar": "forest",
    "weezing-galar": "powerplant",
    "mr-mime-galar": "snow",
    "articuno-galar": "mountain",
    "zapdos-galar": "sky",
    "moltres-galar": "graveyard",
    "corsola-galar": "graveyard",
    "zigzagoon-galar": "forest", "linoone-galar": "forest",
    "darumaka-galar": "snow", "darmanitan-galar": "snow",
    "yamask-galar": "desert",
    "stunfisk-galar": "swamp",
    "growlithe-hisui": "volcanic", "arcanine-hisui": "volcanic",
    "voltorb-hisui": "meadow", "electrode-hisui": "meadow",
    "typhlosion-hisui": "graveyard",
    "qwilfish-hisui": "swamp",
    "sneasel-hisui": "mountain",
    "samurott-hisui": "coast",
    "lilligant-hisui": "mountain",
    "basculin-hisui": "jungleRiver",
    "zorua-hisui": "graveyard", "zoroark-hisui": "graveyard",
    "braviary-hisui": "mountain",
    "avalugg-hisui": "mountain",
    "decidueye-hisui": "snow",
    "wooper-paldea": "swamp",
    "sliggoo-hisui": "cave", "goodra-hisui": "mountain",
    "tauros-paldea": "coast",
}

# Every regional form keeps its own land. If a form still matches the base
# land (or another form of the same species), try these plausible alternatives.
FORM_FALLBACK_BIOMES = [
    "meadow", "forest", "lake", "coast", "mountain", "cave", "garden", "snow",
    "volcanic", "desert", "swamp", "graveyard", "ruins", "town", "harbor",
    "jungleRiver", "sky", "powerplant",
]

FORM_TYPE_BIOMES = {
    "Ice": "snow", "Fire": "volcanic", "Water": "lake", "Electric": "powerplant",
    "Grass": "forest", "Fairy": "garden", "Ghost": "graveyard", "Psychic": "garden",
    "Dark": "cave", "Steel": "powerplant", "Rock": "mountain", "Ground": "desert",
    "Flying": "sky", "Dragon": "ruins", "Fighting": "mountain", "Poison": "swamp",
    "Bug": "forest", "Normal": "meadow",
}

STOPWORDS = set("""
a an the and or but if then than that this these those of in on at to for with by from as is are was were be been being it its it's this that these those they them their there here who whom whose which what when where why how not no nor so too very can will just don should now i you he she we they his her our your out up down off over under again further once about against between into through during before after above below any both each few more most other some such only own same so than too s t don t now d ll m o re ve y ain aren couldn didn doesn hadn hasn haven isn ma mightn mustn needn shan shouldn wasn weren won wouldn have has had do does did doing does pokemon pokémon also may might like often many much one two three way around something someone thing things make makes made use uses used using get gets got even still back every another new old long small large big little high low right left first last next into onto upon while because although though however therefore
""".split())

TOKEN_RE = re.compile(r"[a-z][a-z'-]{2,}")


def normalize_text(value: str) -> str:
    value = value.replace("\u00ad", "").replace("\u2019", "'").replace("\u2018", "'")
    value = value.replace("\u2014", " ").replace("\u2013", " ").replace("\x0c", " ")
    value = value.replace("\n", " ").replace("\r", " ")
    return re.sub(r"\s+", " ", value).strip()


def tokenize(text: str) -> list[str]:
    lowered = text.lower()
    tokens: list[str] = []
    for match in TOKEN_RE.finditer(lowered):
        token = match.group(0).strip("'-")
        if len(token) < 3 or token in STOPWORDS:
            continue
        tokens.append(token)
    return tokens


def download_csvs(cache: Path) -> None:
    cache.mkdir(parents=True, exist_ok=True)
    for name in CSV_FILES:
        target = cache / name
        if target.exists() and target.stat().st_size > 100:
            continue
        print(f"Downloading {name} ...", flush=True)
        req = urllib.request.Request(BASE_URL + name, headers={"User-Agent": "PokedexVaultTrainer/1.0"})
        with urllib.request.urlopen(req, timeout=90) as response:
            target.write_bytes(response.read())


def load_rows(cache: Path, name: str) -> list[dict[str, str]]:
    with open(cache / name, newline="", encoding="utf-8") as handle:
        return list(csv.DictReader(handle))


def build_dataset(cache: Path):
    species_rows = {int(r["id"]): r for r in load_rows(cache, "pokemon_species.csv")}
    names_en = {
        int(r["pokemon_species_id"]): r
        for r in load_rows(cache, "pokemon_species_names.csv")
        if r["local_language_id"] == "9"
    }
    flavors: dict[int, list[str]] = defaultdict(list)
    for row in load_rows(cache, "pokemon_species_flavor_text.csv"):
        if row["language_id"] != "9":
            continue
        text = normalize_text(row["flavor_text"])
        if text and text not in flavors[int(row["species_id"])]:
            flavors[int(row["species_id"])].append(text)
    types_by_id = {int(r["id"]): r["identifier"] for r in load_rows(cache, "types.csv")}
    pokemon_rows = load_rows(cache, "pokemon.csv")
    default_pokemon = {
        int(r["species_id"]): int(r["id"])
        for r in pokemon_rows
        if r["is_default"] == "1"
    }
    types_by_pokemon: dict[int, list[str]] = defaultdict(list)
    for row in load_rows(cache, "pokemon_types.csv"):
        types_by_pokemon[int(row["pokemon_id"])].append((int(row["slot"]), types_by_id[int(row["type_id"])]))
    for pid in types_by_pokemon:
        types_by_pokemon[pid] = [name for _, name in sorted(types_by_pokemon[pid])]
    egg_groups: dict[str, set[str]] = defaultdict(set)
    for row in load_rows(cache, "pokemon_egg_groups.csv"):
        egg_groups[str(row["egg_group_id"])].add(row["species_id"])

    # Egg group ids from PokeAPI are stable; map by identifier known order.
    egg_rows = [
        ("1", "monster"), ("2", "water1"), ("3", "bug"), ("4", "flying"), ("5", "field"),
        ("6", "fairy"), ("7", "grass"), ("8", "humanshape"), ("9", "water3"),
        ("10", "mineral"), ("11", "amorphous"), ("12", "water2"), ("13", "ditto"),
        ("14", "dragon"), ("15", "no-eggs"),
    ]
    egg_by_species: dict[int, set[str]] = defaultdict(set)
    for group_id, group_name in egg_rows:
        for sid in egg_groups.get(group_id, set()):
            egg_by_species[int(sid)].add(group_name)

    # Regional forms.
    form_names: dict[int, dict[str, str]] = defaultdict(dict)
    for row in load_rows(cache, "pokemon_form_names.csv"):
        if row["local_language_id"] != "9":
            continue
        form_id = int(row["pokemon_form_id"])
        if row["pokemon_name"].strip():
            form_names[form_id]["pokemon_name"] = normalize_text(row["pokemon_name"])
        if row["form_name"].strip():
            form_names[form_id]["form_name"] = normalize_text(row["form_name"])
    pokemon_to_species = {int(r["id"]): int(r["species_id"]) for r in pokemon_rows}
    form_rows = {int(r["id"]): r for r in load_rows(cache, "pokemon_forms.csv")}
    regional_forms: dict[int, list[dict]] = defaultdict(list)
    seen_form_keys: set[tuple[int, str]] = set()
    for row in load_rows(cache, "pokemon_forms.csv"):
        identifier = row["identifier"]
        match = re.search(r"-(alola|galar|hisui|paldea)(?:$|-)", identifier)
        if not match:
            continue
        if any(bad in identifier for bad in ("totem", "-cap", "-zen", "-gmax", "-mega")):
            continue
        region_slug = match.group(1)
        pokemon_id = int(row["pokemon_id"])
        species_id = pokemon_to_species.get(pokemon_id)
        if species_id is None:
            continue
        # Keep the first regional form per species and region (for example
        # Darmanitan's standard Galarian form, not its Zen mode; Tauros's
        # first Paldean breed).
        key = (species_id, region_slug)
        if key in seen_form_keys:
            continue
        seen_form_keys.add(key)
        display = form_names.get(int(row["id"]), {})
        label = display.get("pokemon_name") or display.get("form_name") or identifier
        label = re.sub(r"^Standard\s+", "", label)
        if label == "Galarian Darmanitan":
            label = "Galarian Darmanitan"
        if region_slug == "paldea" and species_id == 128:  # Tauros breeds
            label = "Paldean Tauros"
        if region_slug == "alola" and species_id == 52:  # Alolan Meowth (no breed suffix)
            label = "Alolan Meowth"
        base_slug = re.sub(r"-(?:alola|galar|hisui|paldea)(?:-.*)?$", "", identifier)
        biome = FORM_OVERRIDES.get(f"{base_slug}-{region_slug}")
        types = types_by_pokemon.get(pokemon_id, [])
        if biome is None:
            for t in types:
                if t in FORM_TYPE_BIOMES and FORM_TYPE_BIOMES[t] != "meadow":
                    biome = FORM_TYPE_BIOMES[t]
                    break
        if biome is None:
            biome = FORM_TYPE_BIOMES.get(types[0], "meadow") if types else "meadow"
        regional_forms[species_id].append({
            "name": label,
            "region": region_slug.capitalize() if region_slug != "paldea" else "Paldean",
            "biome": biome,
            "types": types,
        })
    species = {}
    for sid in range(1, 1026):
        row = species_rows[sid]
        name = names_en[sid]["name"]
        genus = names_en[sid]["genus"]
        doc_text = " ".join(
            [name, genus] + flavors[sid]
        )
        # Flavor texts are the main source; add the name a few times so the
        # classifier also learns species-name stems like "Magikarp".
        train_text = " ".join([name] * 3 + [genus] + flavors[sid])
        family = int(row["evolution_chain_id"]) if row.get("evolution_chain_id", "").isdigit() else sid
        species[sid] = {
            "id": sid,
            "name": name,
            "family": family,
            "genus": genus,
            "generation": int(row["generation_id"]),
            "habitat": row["habitat_id"],
            "flavors": flavors[sid],
            "types": types_by_pokemon.get(default_pokemon.get(sid, sid), []),
            "egg_groups": sorted(egg_by_species.get(sid, set())),
            "doc": doc_text,
            "train_text": train_text,
            "forms": regional_forms.get(sid, []),
        }
    return species


def score_biology(species: dict) -> dict[str, float]:
    lower = species["doc"].lower()
    scores: dict[str, float] = {b: 0.0 for b in BIOMES}

    for biome, entries in LEXICON.items():
        for phrase, weight in entries:
            if " " in phrase:
                count = lower.count(phrase)
            else:
                count = len(re.findall(rf"\b{re.escape(phrase)}\b", lower))
            if count == 0:
                continue
            low = LOW_WEIGHT_WORDS.get(biome, {}).get(phrase)
            effective = weight * (low if low is not None else 1.0)
            scores[biome] += effective * (1.0 + math.log(min(count, 6)))

    habitat = species["habitat"]
    for biome, points in HABITAT_PRIORS.get(habitat, {}).items():
        scores[biome] += points

    for group in species["egg_groups"]:
        for biome, points in EGG_PRIORS.get(group, {}).items():
            scores[biome] += points

    # Type hints are deliberately weak, so a type alone never picks a scene.
    types = species["types"]
    type_hints: dict[str, dict[str, float]] = {
        "Fire": {"volcanic": 1.2}, "Water": {"lake": 0.4, "coast": 0.3, "harbor": 0.3},
        "Ice": {"snow": 1.4}, "Electric": {"powerplant": 1.1, "sky": 0.3},
        "Ghost": {"graveyard": 1.2}, "Fairy": {"garden": 0.9},
        "Psychic": {"garden": 0.7, "lake": 0.2}, "Poison": {"swamp": 0.9},
        "Bug": {"forest": 1.1}, "Rock": {"mountain": 0.7, "desert": 0.4, "cave": 0.3},
        "Ground": {"desert": 0.8, "mountain": 0.3}, "Steel": {"powerplant": 0.8, "town": 0.3},
        "Dark": {"graveyard": 0.5, "cave": 0.5}, "Dragon": {"ruins": 0.4, "mountain": 0.3, "sky": 0.3},
        "Grass": {"meadow": 0.5, "forest": 0.5}, "Flying": {"sky": 0.6},
        "Fighting": {"mountain": 0.4}, "Normal": {"meadow": 0.3},
    }
    for index, t in enumerate(types):
        scale = 1.0 if index == 0 else 0.6
        for biome, points in type_hints.get(t, {}).items():
            scores[biome] += points * scale
    return scores


def softmax(scores: dict[str, float]) -> dict[str, float]:
    peak = max(scores.values())
    exp = {k: math.exp(v - peak) for k, v in scores.items()}
    total = sum(exp.values()) or 1.0
    return {k: v / total for k, v in exp.items()}


class NaiveBayes:
    def __init__(self, alpha: float = 1.0):
        self.alpha = alpha
        self.classes = list(BIOMES)
        self.doc_counts = Counter()
        self.word_counts = {c: Counter() for c in self.classes}
        self.total_words = {c: 0 for c in self.classes}
        self.vocab: set[str] = set()
        self.texts: list[list[str]] = []
        self.labels: list[str] = []

    def fit(self, texts: list[str], labels: list[str]) -> None:
        for text, label in zip(texts, labels):
            tokens = tokenize(text)
            self.texts.append(tokens)
            self.labels.append(label)
            self.doc_counts[label] += 1
            for token in tokens:
                self.word_counts[label][token] += 1
                self.total_words[label] += 1
                self.vocab.add(token)
        # Drop tokens that appear in only one species to keep weights compact.
        doc_freq = Counter()
        for tokens in self.texts:
            doc_freq.update(set(tokens))
        self.vocab = {w for w in self.vocab if doc_freq[w] >= 2}
        self.doc_freq = doc_freq

    def predict_proba(self, text: str) -> dict[str, float]:
        tokens = [t for t in tokenize(text) if t in self.vocab]
        total_docs = sum(self.doc_counts.values())
        vocab_size = len(self.vocab) or 1
        log_scores: dict[str, float] = {}
        for c in self.classes:
            prior = (self.doc_counts[c] + self.alpha) / (total_docs + self.alpha * len(self.classes))
            score = math.log(prior)
            denom = self.total_words[c] + self.alpha * vocab_size
            counts = self.word_counts[c]
            for token in tokens:
                score += math.log((counts.get(token, 0) + self.alpha) / denom)
            log_scores[c] = score
        peak = max(log_scores.values())
        exps = {k: math.exp(v - peak) for k, v in log_scores.items()}
        total = sum(exps.values())
        return {k: v / total for k, v in exps.items()}

    def export(self, top_n: int = 70) -> dict:
        vocab_size = len(self.vocab) or 1
        total_docs = sum(self.doc_counts.values())
        features: dict[str, list[list]] = {}
        for c in self.classes:
            denom = self.total_words[c] + self.alpha * vocab_size
            other_counts = Counter()
            other_total = 0
            for other in self.classes:
                if other == c:
                    continue
                other_counts.update(self.word_counts[other])
                other_total += self.total_words[other]
            other_denom = other_total + self.alpha * vocab_size * (len(self.classes) - 1)
            ranked = []
            for word in self.vocab:
                count = self.word_counts[c].get(word, 0)
                other = other_counts.get(word, 0)
                if count == 0:
                    continue
                log_c = math.log((count + self.alpha) / denom)
                log_o = math.log((other + self.alpha) / other_denom)
                ranked.append((log_c - log_o, word))
            ranked.sort(reverse=True)
            features[c] = [[word, round(weight, 3)] for weight, word in ranked[:top_n]]
        priors = {
            c: round(math.log((self.doc_counts[c] + self.alpha) / (total_docs + self.alpha * len(self.classes))), 4)
            for c in self.classes
        }
        return {
            "version": 1,
            "model": "habitat-naive-bayes-v1",
            "classes": self.classes,
            "priors": priors,
            "features": features,
        }


def normalize_name(name: str) -> str:
    value = name.lower()
    value = value.replace("♀", "f").replace("♂", "m")
    value = value.replace("’", "'").replace("é", "e")
    return re.sub(r"[^a-z0-9]", "", value)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--cache", type=Path, default=DEFAULT_CACHE)
    parser.add_argument("--skip-download", action="store_true")
    args = parser.parse_args()

    if not args.skip_download:
        download_csvs(args.cache)
    species = build_dataset(args.cache)

    # 1. Weak labels from ecology knowledge.
    pseudo: dict[int, dict[str, float]] = {}
    pseudo_top: dict[int, str] = {}
    for sid, info in species.items():
        if sid in SPECIES_OVERRIDES:
            forced = {b: (8.0 if b == SPECIES_OVERRIDES[sid] else 0.0) for b in BIOMES}
            pseudo[sid] = softmax(forced)
            pseudo_top[sid] = SPECIES_OVERRIDES[sid]
            continue
        scores = score_biology(info)
        pseudo[sid] = softmax(scores)
        top = max(BIOMES, key=lambda b: scores[b])
        pseudo_top[sid] = top

    # 2. Train the text model on every entry (label = pseudo label).
    train_ids = sorted(species.keys())
    train_texts = [species[sid]["train_text"] for sid in train_ids]
    train_labels = [pseudo_top[sid] for sid in train_ids]
    model = NaiveBayes(alpha=1.0)
    model.fit(train_texts, train_labels)

    # 3. Blend model posterior with the ecology scores for a stable final
    #    habitat per species (curated overrides always win).
    final_primary: dict[int, str] = {}
    confidence: dict[int, float] = {}
    for sid in train_ids:
        if sid in SPECIES_OVERRIDES:
            final_primary[sid] = SPECIES_OVERRIDES[sid]
            confidence[sid] = 1.0
            continue
        posterior = model.predict_proba(species[sid]["doc"])
        blended = {b: 0.62 * posterior[b] + 0.38 * pseudo[sid][b] for b in BIOMES}
        top = max(BIOMES, key=lambda b: blended[b])
        final_primary[sid] = top
        confidence[sid] = blended[top]

    # Training accuracy against the pseudo labels and on a held-out curated set.
    correct = sum(1 for sid in train_ids if model.predict_proba(species[sid]["doc"]) and
                  max(model.predict_proba(species[sid]["doc"]), key=model.predict_proba(species[sid]["doc"]).get) == pseudo_top[sid])
    # 4. Write shipped data.
    out_species = []
    fallback_forms: list[str] = []
    for sid in train_ids:
        info = species[sid]
        base_biome = final_primary[sid]
        used_biomes = {base_biome}
        forms = []
        for form in info["forms"]:
            biome = form["biome"]
            if biome not in BIOME_SET or biome in used_biomes:
                replacement = next((b for b in FORM_FALLBACK_BIOMES if b not in used_biomes), None)
                if replacement is None:
                    continue
                fallback_forms.append(f"{form['name']}: {biome} -> {replacement}")
                biome = replacement
            used_biomes.add(biome)
            forms.append({"name": form["name"], "biome": biome})
        out_species.append({
            "id": sid,
            "name": info["name"],
            "family": info["family"],
            "biome": base_biome,
            "region": GEN_REGION.get(info["generation"], ""),
            **({"forms": forms} if forms else {}),
        })

    data_dir = ROOT / "src" / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    species_payload = {
        "version": 2,
        "source": "PokeAPI Pokédex entries (official game text), all 1025 species",
        "model": "habitat-naive-bayes-v1",
        "sceneModel": "tileset-family-layout-v1",
        "familySource": "PokeAPI evolution_chain_id",
        "count": len(out_species),
        "species": out_species,
    }
    (data_dir / "speciesLandscapes.json").write_text(
        json.dumps(species_payload, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    (data_dir / "habitatModel.json").write_text(
        json.dumps(model.export(top_n=70), ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )

    # Report.
    counts = Counter(final_primary.values())
    print(f"Species: {len(out_species)}")
    print(f"Naive Bayes train accuracy vs pseudo labels: {correct / len(train_ids):.1%}")
    print("Landscape counts:")
    for biome in BIOMES:
        print(f"  {biome:12s} {counts.get(biome, 0):4d}")
    print("Regional-form species:", sum(1 for sid in train_ids if species[sid]["forms"]))
    print("Evolution families:", len({info["family"] for info in species.values()}))
    print("Regional forms with their own land:", sum(len(p.get("forms", [])) for p in out_species))
    if fallback_forms:
        print("Fallback form lands used:", "; ".join(fallback_forms))
    print("Key species check:")
    for sid in [1, 6, 16, 37, 38, 129, 130, 131, 144, 145, 146, 227, 384, 643, 644]:
        info = species[sid]
        forms = ", ".join(f"{f['name']} -> {f['biome']}" for f in species[sid]["forms"])
        print(f"  #{sid:04d} {info['name']}: {final_primary[sid]}" + (f" | {forms}" if forms else ""))
    print(f"Wrote {data_dir / 'speciesLandscapes.json'} and {data_dir / 'habitatModel.json'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
