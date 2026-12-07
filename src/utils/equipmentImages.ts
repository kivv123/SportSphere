import type { Equipment } from '../types';

export const EQUIPMENT_IMAGES = {
  badmintonRacket: '/src/assets/images/eq_badminton_racket_1795064225680.jpg',
  shuttlecockTube: '/src/assets/images/eq_shuttlecock_tube_1795064225873.jpg',
  futsalBall: '/src/assets/images/eq_futsal_ball_1795064226762.jpg',
  keeperBibs: '/src/assets/images/eq_keeper_bibs_1795064228392.jpg',
  basketballKit: '/src/assets/images/eq_basketball_kit_1795064227931.jpg',
  tennisKit: '/src/assets/images/eq_tennis_kit_1795064227806.jpg',
  padelKit: '/src/assets/images/eq_padel_kit_1796033363981.jpg',
  agilityGear: '/src/assets/images/eq_agility_gear_1795064227496.jpg',
  scoreboardAid: '/src/assets/images/eq_scoreboard_aid_1795064228123.jpg',
} as const;

export const EQUIPMENT_IMAGE_PRESETS: Array<{ label: string; url: string }> = [
  { label: 'Badminton Rackets', url: EQUIPMENT_IMAGES.badmintonRacket },
  { label: 'Feather Shuttlecock Tube', url: EQUIPMENT_IMAGES.shuttlecockTube },
  { label: 'Futsal Match Ball', url: EQUIPMENT_IMAGES.futsalBall },
  { label: 'Goalkeeper Gloves & Bibs', url: EQUIPMENT_IMAGES.keeperBibs },
  { label: 'Basketball & Court Gear', url: EQUIPMENT_IMAGES.basketballKit },
  { label: 'Tennis Racket & Balls', url: EQUIPMENT_IMAGES.tennisKit },
  { label: 'Padel Rackets & Balls', url: EQUIPMENT_IMAGES.padelKit },
  { label: 'Agility Cones & Speed Ladder', url: EQUIPMENT_IMAGES.agilityGear },
  { label: 'Scoreboard & First-Aid Kit', url: EQUIPMENT_IMAGES.scoreboardAid },
];

export function resolveEquipmentImageUrl(
  item: Pick<Equipment, 'name' | 'category' | 'sport_type' | 'image_url'>
): string {
  if (item.image_url && item.image_url.trim()) {
    return item.image_url;
  }
  const n = item.name.toLowerCase();
  const c = item.category.toLowerCase();
  if (n.includes('shuttle') || (item.sport_type === 'badminton' && c === 'consumables')) {
    return EQUIPMENT_IMAGES.shuttlecockTube;
  }
  if (item.sport_type === 'badminton' || n.includes('badminton')) {
    return EQUIPMENT_IMAGES.badmintonRacket;
  }
  if (item.sport_type === 'futsal') {
    if (n.includes('glove') || n.includes('bib') || c === 'apparel' || c === 'protective') {
      return EQUIPMENT_IMAGES.keeperBibs;
    }
    return EQUIPMENT_IMAGES.futsalBall;
  }
  if (item.sport_type === 'basketball' || n.includes('basketball')) {
    if (n.includes('clock') || c === 'electronics') {
      return EQUIPMENT_IMAGES.scoreboardAid;
    }
    return EQUIPMENT_IMAGES.basketballKit;
  }
  if (item.sport_type === 'tennis' || n.includes('tennis')) {
    return EQUIPMENT_IMAGES.tennisKit;
  }
  if (item.sport_type === 'padel' || n.includes('padel')) {
    return EQUIPMENT_IMAGES.padelKit;
  }
  if (n.includes('cone') || n.includes('ladder') || c === 'training') {
    return EQUIPMENT_IMAGES.agilityGear;
  }
  return EQUIPMENT_IMAGES.scoreboardAid;
}
