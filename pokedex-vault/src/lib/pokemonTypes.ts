export const POKEMON_TYPES = [
  'Normal',
  'Fire',
  'Water',
  'Electric',
  'Grass',
  'Ice',
  'Fighting',
  'Poison',
  'Ground',
  'Flying',
  'Psychic',
  'Bug',
  'Rock',
  'Ghost',
  'Dragon',
  'Dark',
  'Steel',
  'Fairy',
] as const;

export type PokemonType = (typeof POKEMON_TYPES)[number];

export const MAX_POKEMON_TYPES = 2;

interface TypeStyle {
  background: string;
  color: string;
}

const TYPE_STYLES: Record<PokemonType, TypeStyle> = {
  Normal: { background: '#6F7059', color: '#FFF8EE' },
  Fire: { background: '#B53D16', color: '#FFF8EE' },
  Water: { background: '#2F6CC7', color: '#FFF8EE' },
  Electric: { background: '#E7B400', color: '#231B00' },
  Grass: { background: '#347A30', color: '#FFF8EE' },
  Ice: { background: '#63BFC0', color: '#062022' },
  Fighting: { background: '#A82622', color: '#FFF8EE' },
  Poison: { background: '#7C2F92', color: '#FFF8EE' },
  Ground: { background: '#BE9A3B', color: '#201800' },
  Flying: { background: '#7463CC', color: '#FFF8EE' },
  Psychic: { background: '#B23A68', color: '#FFF8EE' },
  Bug: { background: '#5E7014', color: '#FFFFFF' },
  Rock: { background: '#6F5D1E', color: '#FFF8EE' },
  Ghost: { background: '#5A427E', color: '#FFF8EE' },
  Dragon: { background: '#5630C7', color: '#FFF8EE' },
  Dark: { background: '#554239', color: '#FFF8EE' },
  Steel: { background: '#8A8CA3', color: '#10141C' },
  Fairy: { background: '#A94678', color: '#FFF8EE' },
};

export function typeStyle(type: PokemonType): TypeStyle {
  return TYPE_STYLES[type];
}

/** Keeps only known types, in order, with no duplicates and at most two. */
export function normalizePokemonTypes(value: unknown): PokemonType[] {
  if (!Array.isArray(value)) return [];
  const result: PokemonType[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const normalized = entry.trim().toLowerCase();
    const match = POKEMON_TYPES.find((type) => type.toLowerCase() === normalized);
    if (match && !result.includes(match)) {
      result.push(match);
    }
    if (result.length >= MAX_POKEMON_TYPES) break;
  }
  return result;
}
