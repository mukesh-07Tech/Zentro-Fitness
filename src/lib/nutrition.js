// Nutrient = per-100g value x grams / 100. Non-gram units need an explicitly stored conversion; nothing is guessed.
const r1 = (v) => Math.round(v * 10) / 10;

export function gramsFor(food, qty, unit) {
  const q = Number(qty);
  if (!(q > 0)) throw new Error('Quantity must be greater than zero');
  if (unit === 'g') return q;
  if (unit === 'ml') {
    if (!food.density_g_per_ml) throw new Error(`No density stored for ${food.name}; use grams or add a density`);
    return q * Number(food.density_g_per_ml);
  }
  if (unit === 'serving') {
    if (!food.grams_per_serving) throw new Error(`No serving weight stored for ${food.name}; use grams or add a serving weight`);
    return q * Number(food.grams_per_serving);
  }
  throw new Error('Unknown unit');
}
export function nutrients(food, grams) {
  const f = grams / 100;
  return { kcal: r1(food.kcal_per_100g * f), protein_g: r1(food.protein_g * f), carbs_g: r1(food.carbs_g * f), fat_g: r1(food.fat_g * f), fibre_g: r1(food.fibre_g * f) };
}
export const ZERO = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0 };
export const sumNutrients = (list) => list.reduce((a, n) => ({ kcal: r1(a.kcal + n.kcal), protein_g: r1(a.protein_g + n.protein_g), carbs_g: r1(a.carbs_g + n.carbs_g), fat_g: r1(a.fat_g + n.fat_g), fibre_g: r1(a.fibre_g + n.fibre_g) }), { ...ZERO });
export const MEALS = [['breakfast', 'Breakfast'], ['morning_snack', 'Morning snack'], ['pre_workout', 'Pre-workout'], ['lunch', 'Lunch'], ['post_workout', 'Post-workout'], ['evening_snack', 'Evening snack'], ['dinner', 'Dinner']];
