import type { CardRarity } from './types';

export interface CardRarityMeta {
  value: CardRarity;
  /** Category name, for example "Ultra Rare". */
  label: string;
  /** Short glow wording shown in the Rarity list. */
  glowLabel: string;
  /** Card types covered by this group, shown under the Rarity list. */
  description: string;
  /** Small color dot beside the Rarity label in edit mode. */
  dotBackground: string;
}

/** The six card rarity groups, from the plainest to the most special. */
export const CARD_RARITY_OPTIONS: readonly CardRarityMeta[] = [
  {
    value: 'common',
    label: 'Common',
    glowLabel: 'no glow',
    description: 'Standard commons',
    dotBackground: '#7b8988',
  },
  {
    value: 'uncommon',
    label: 'Uncommon',
    glowLabel: 'silver glow',
    description: 'Standard uncommons',
    dotBackground: '#c6d2da',
  },
  {
    value: 'rare',
    label: 'Rare',
    glowLabel: 'gold glow',
    description: 'Regular Rares, Holo Rares, and Reverse Holos',
    dotBackground: '#e9bd63',
  },
  {
    value: 'ultra-rare',
    label: 'Ultra Rare',
    glowLabel: 'purple/cyan glow',
    description: 'Full Arts, Illustration Rares (IR), ex/V/GX',
    dotBackground: 'linear-gradient(135deg, #c084fc 0%, #22d3ee 100%)',
  },
  {
    value: 'secret-rare',
    label: 'Secret Rare',
    glowLabel: 'prismatic glow',
    description:
      'Special Illustration Rares (SIR), Alternate Arts, Shining, Gold Stars, Hyper Rares',
    dotBackground:
      'conic-gradient(from 210deg, #ff7a8a, #ffd36b, #8ff0a4, #7ad7ff, #c79bff, #ff7a8a)',
  },
  {
    value: 'promo',
    label: 'Promo',
    glowLabel: 'blue/emerald glow',
    description: 'Black Star Promos, Trophy/Contest cards, Special Sets',
    dotBackground: 'linear-gradient(135deg, #60a5fa 0%, #34d399 100%)',
  },
];

const RARITY_META = Object.fromEntries(
  CARD_RARITY_OPTIONS.map((option) => [option.value, option]),
) as Record<CardRarity, CardRarityMeta>;

export function isCardRarityValue(value: unknown): value is CardRarity {
  return CARD_RARITY_OPTIONS.some((option) => option.value === value);
}

export function getCardRarityMeta(rarity: CardRarity): CardRarityMeta {
  return RARITY_META[rarity];
}
