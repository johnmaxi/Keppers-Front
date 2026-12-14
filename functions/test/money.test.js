// Pruebas unitarias de las reglas de dinero (no requieren emulador).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { commissionFor, isBlockedByDebt, currentSaldo } = require("../lib/money");

test("comisión 15 % redondeada", () => {
  assert.equal(commissionFor(30000), 4500);
  assert.equal(commissionFor(45000), 6750);
  assert.equal(commissionFor(33333), 5000);
  assert.equal(commissionFor(0), 0);
  assert.equal(commissionFor(-100), 0);
  assert.equal(commissionFor("30000"), 0);
  assert.equal(commissionFor(NaN), 0);
});

test("bloqueo por deuda solo por debajo de -5.000", () => {
  assert.equal(isBlockedByDebt(-5000), false);
  assert.equal(isBlockedByDebt(-5001), true);
  assert.equal(isBlockedByDebt(0), false);
  assert.equal(isBlockedByDebt(undefined), false);
});

test("saldo actual tolera campos ausentes o inválidos", () => {
  assert.equal(currentSaldo({ saldo: 1200 }), 1200);
  assert.equal(currentSaldo({}), 0);
  assert.equal(currentSaldo({ saldo: "x" }), 0);
  assert.equal(currentSaldo(undefined), 0);
});
