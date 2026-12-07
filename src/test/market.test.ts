import test from "node:test";
import assert from "node:assert/strict";

import { buildTitleMatcher, autoVariants, conditionGroup, parseShots } from "../client/market.js";

test("buildTitleMatcher: model token matches spacing and hyphen variants", () => {
  const m = buildTitleMatcher("fujifilm x100vi");
  for (const t of ["Fujifilm X100VI Negra", "Cámara Fujifilm X100 VI", "POCOS DISPAROS Cámara Fujifilm X-100VI", "x100vi"]) {
    assert.equal(m(t), true, t);
  }
});

test("buildTitleMatcher: other models and unrelated items are rejected", () => {
  const m = buildTitleMatcher("fujifilm x100vi");
  for (const t of ["Fujifilm X100V plata", "Fujifilm X100F", "Llantas Golf VI", "GTA VI Xbox"]) {
    assert.equal(m(t), false, t);
  }
});

test("buildTitleMatcher: without digits every word is required", () => {
  const m = buildTitleMatcher("bicicleta brompton");
  assert.equal(m("Bicicleta plegable Brompton M6L"), true);
  assert.equal(m("Bicicleta de montaña"), false);
});

test("autoVariants: adds spaced and model-only spellings", () => {
  const v = autoVariants("Fujifilm X100VI");
  assert.ok(v.includes("fujifilm x100vi"));
  assert.ok(v.includes("x100vi"));
  assert.ok(v.some((s) => s.includes("100 vi")));
});

test("conditionGroup: maps Wallapop condition labels", () => {
  assert.equal(conditionGroup("Nuevo"), "new");
  assert.equal(conditionGroup("Sin abrir"), "new");
  assert.equal(conditionGroup("Como nuevo"), "like_new");
  assert.equal(conditionGroup("En su caja"), "like_new");
  assert.equal(conditionGroup("Buen estado"), "used");
  assert.equal(conditionGroup(""), "unknown");
});

test("parseShots: reads shutter counts in several formats", () => {
  assert.equal(parseShots("solo 3.011 disparos"), 3011);
  assert.equal(parseShots("Tan solo 8585 disparos (última foto)"), 8585);
  assert.equal(parseShots("unos 25.000 disparos"), 25000);
  assert.equal(parseShots("12k shots"), undefined);
  assert.equal(parseShots("sin datos"), undefined);
});
