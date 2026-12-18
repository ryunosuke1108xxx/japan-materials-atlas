// 項目名（claims.field）の表示名。番号つき（materials_noted_2 など）は元の名前で引く。
import type { Lang } from '../i18n/ui';

const LABELS: Record<string, [string, string]> = {
  opened_year: ['開業年', 'Opened'],
  completed_year: ['竣工年', 'Completed'],
  rooms: ['客室数', 'Rooms'],
  stay_type: ['宿の種類', 'Type'],
  build_type: ['新築・改修', 'New build / renovation'],
  former_use: ['元の用途', 'Former use'],
  official_site: ['公式サイト', 'Official site'],
  materials_noted: ['出典にある素材', 'Materials named in sources'],
  design_credit: ['設計', 'Design credit'],
  feature: ['特徴', 'Characteristics'],
  uses: ['用途', 'Uses'],
  origin_region: ['産地', 'Origin'],
  history: ['歴史', 'History'],
  traditional_craft_designation: ['伝統的工芸品の指定（年）', 'Designated traditional craft (year)'],
  material_composition: ['原料', 'Composition'],
  market_share: ['生産の割合', 'Production share'],
  national_planted_forest_share: ['人工林に占める割合', 'Share of planted forest'],
  jas_established: ['JAS制定', 'JAS standard established'],
  gi_registration: ['地理的表示（GI）', 'Geographical indication (GI)'],
  unesco: ['ユネスコ無形文化遺産', 'UNESCO Intangible Heritage'],
  perf_density: ['密度', 'Density'],
  perf_fire_resistance: ['燃えにくさ', 'Fire resistance'],
  perf_specific_gravity: ['比重', 'Specific gravity'],
  perf_firing_temperature: ['焼成温度', 'Firing temperature'],
  perf_dimensions: ['寸法（製品の例）', 'Dimensions (example product)'],
  perf_layer_thickness_outer: ['塗り厚（外側・例）', 'Coat thickness, exterior (example)'],
  perf_layer_thickness_inner: ['塗り厚（内側・例）', 'Coat thickness, interior (example)'],
  perf_strength_vs_steel: ['強さ（鋼との比較）', 'Strength vs steel'],
  perf_weight_vs_steel: ['重さ（鋼との比較）', 'Weight vs steel'],
  perf_culm_diameter_madake: ['稈の太さ（マダケ）', 'Culm diameter (madake)'],
  perf_culm_height_madake: ['稈の高さ（マダケ）', 'Culm height (madake)'],
  perf_planted_forest_area_share: ['人工林の面積の割合', 'Planted forest area share'],
};
const VALUES: Record<string, [string, string]> = {
  renovation: ['改修', 'Renovation'],
  new: ['新築', 'New build'],
};

export const baseField = (f: string) => f.replace(/_\d+$/, '');
export function fieldLabel(field: string, lang: Lang): string {
  const l = LABELS[baseField(field)];
  if (l) return lang === 'en' ? l[1] : l[0];
  return field.replace(/^perf_/, '').replace(/_/g, ' ');
}
export function showValue(field: string, value: string, lang: Lang): string {
  const v = VALUES[value];
  if (baseField(field) === 'build_type' && v) return lang === 'en' ? v[1] : v[0];
  return value;
}
export const isPerf = (f: string) => f.startsWith('perf_');
