import test from 'node:test';
import assert from 'node:assert/strict';
import { gramsFor, nutrients, sumNutrients, ZERO } from '../src/lib/nutrition.js';

// Fixture values are for testing the arithmetic only; they are not shipped as app data.
const oats = { name: 'Test oats', kcal_per_100g: 400, protein_g: 12, carbs_g: 60, fat_g: 8, fibre_g: 10, grams_per_serving: 40 };
const milk = { name: 'Test milk', kcal_per_100g: 60, protein_g: 3, carbs_g: 5, fat_g: 3, fibre_g: 0, density_g_per_ml: 1.03 };

test('nutrient = per-100g x grams / 100', () => {
  assert.deepEqual(nutrients(oats, 50), { kcal: 200, protein_g: 6, carbs_g: 30, fat_g: 4, fibre_g: 5 });
});
test('gram, ml and serving conversions use stored values', () => {
  assert.equal(gramsFor(oats, 50, 'g'), 50);
  assert.equal(gramsFor(oats, 2, 'serving'), 80);
  assert.ok(Math.abs(gramsFor(milk, 200, 'ml') - 206) < 1e-9);
});
test('refuses unit conversions that are not defined', () => {
  assert.throws(() => gramsFor(oats, 100, 'ml'), /No density/);
  assert.throws(() => gramsFor(milk, 1, 'serving'), /No serving weight/);
  assert.throws(() => gramsFor(oats, 0, 'g'), /greater than zero/);
  assert.throws(() => gramsFor(oats, 5, 'cup'), /Unknown unit/);
});
test('meal totals add up with one-decimal rounding', () => {
  const total = sumNutrients([nutrients(oats, 50), nutrients(milk, gramsFor(milk, 200, 'ml'))]);
  assert.equal(total.kcal, 323.6);
  assert.deepEqual(sumNutrients([]), ZERO);
});
