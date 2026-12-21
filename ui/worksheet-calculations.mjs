// Client-side compositions of the existing Code Mode steps. The server never imports these.
import { run } from "../src/code-mode.ts";

function compute(use, input) {
  const step = run({ use, input, speed: "direct", intent: "check" });
  if (step.wait && step.status !== "blocked") throw new Error("worksheet_incomplete");
  return step.output;
}

function fields(data, keys) {
  if (!data || typeof data !== "object" || Object.getPrototypeOf(data) !== Object.prototype ||
      Object.keys(data).some(k => !keys.includes(k))) throw new Error("invalid_worksheet_fields");
}

function whole(value, min = 0, max = 100000) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error("invalid_worksheet_number");
  return value;
}

function scope(name) {
  if (typeof name !== "string" || !name.trim() || name.length > 64 || /[<>\p{Cc}\p{Cf}]/u.test(name))
    throw new Error("invalid_scope");
}

function difference(actual, target, unit) {
  return compute("pack:numbers-sanity", { actual, target, unit });
}

// Work in whole seconds. A timed sample is part of the order, never extra work.
function order(input) {
  fields(input, ["quantity", "availableMinutes", "setupMinutes", "reserveMinutes", "fastMinutes", "slowMinutes", "sampleMinutes"]);
  const quantity = whole(input.quantity, 1, 999);
  const available = whole(input.availableMinutes, 0, 10080) * 60;
  const fixed = (whole(input.setupMinutes, 0, 1440) + whole(input.reserveMinutes, 0, 1440)) * 60;
  const fast = whole(input.fastMinutes, 1, 1440) * 60;
  const slow = whole(input.slowMinutes, input.fastMinutes, 1440) * 60;
  const sampleSize = Math.min(3, quantity);
  const timed = input.sampleMinutes !== undefined;
  const pace = timed ? whole(input.sampleMinutes, 1, 4320) * 60 / sampleSize : slow;
  const productive = Math.max(0, available - fixed);
  const compare = seconds => difference(available, fixed + quantity * seconds, "seconds");
  const early = compare(fast), late = compare(slow), actual = timed ? compare(pace) : late;
  const fit = Math.min(quantity, Math.floor(productive / pace));
  return {
    fit, remaining: quantity - fit, sampleSize, paceSeconds: pace, productiveSeconds: productive,
    limitSeconds: Math.floor(productive * sampleSize / quantity),
    earliestSeconds: early.target, latestSeconds: late.target, marginSeconds: actual.delta,
    status: !timed && early.reached && !late.reached ? "time_sample" : actual.reached ? "fits" : "short",
    outsideEstimate: timed && (pace < fast || pace > slow), approved: false,
  };
}

function attendance({ registered, paid }) {
  whole(paid, 0, whole(registered));
}

// Expectations belong to the person. Never derive them from the method being tested.
function rule(input, observation) {
  fields(input, ["scope", "count", "required", "cases"]);
  scope(input.scope);
  const { count, cases, required } = input;
  whole(required, 1);
  if (!["paid", "registered"].includes(count) || !Array.isArray(cases) || cases.length < 2 || cases.length > 20)
    throw new Error("invalid_rule");
  const examples = [], expected = [], paid = [], registered = [];
  for (const row of cases) {
    fields(row, ["registered", "paid", "expected"]);
    attendance(row);
    examples.push(row.registered + " registered, " + row.paid + " paid");
    expected.push(String(whole(row.expected, 0, required)));
    paid.push(difference(row.paid, required, "paid").missing);
    registered.push(difference(row.registered, required, "registered").missing);
  }
  const plan = compute("spec", { scope: input.scope, examples, expected, excluded: "Other workshops" });
  const test = numbers => compute("build", { expected: plan.tests.map(pair => pair[1]), observed: numbers.map(String) });
  const payments = test(paid), bookings = test(registered);
  const matches = { paid: cases.length - payments.outstanding.length, registered: cases.length - bookings.outstanding.length };
  const observations = count === "paid" ? payments.observations : bookings.observations;
  const distinct = paid.some((gap, i) => gap !== registered[i]);
  const passed = matches[count] === cases.length && distinct;
  let gap = null;
  if (observation !== undefined) {
    fields(observation, ["scope", "registered", "paid"]);
    if (observation.scope !== input.scope) throw new Error("scope_mismatch");
    attendance(observation);
    if (passed) gap = difference(observation[count], required, count).missing;
  }
  return { paid, registered, matches, observations, distinct, passed, gap, verified: false, approved: false };
}

const inputs = ["fixed", "price", "variable", "registered", "paid", "seats"];

function validateWorkshop(data) {
  attendance(data);
  whole(data.seats);
  for (const key of ["fixed", "price", "variable"]) whole(data[key], 0, 10000000);
}

function costs({ fixed, price, variable, seats }) {
  const { units, balance, minimumPrice, fixedLimit } = compute("pack:break-even", { fixed, price, variable, paying: seats });
  const full = seats ? Object.freeze({ balance, minimumPrice, fixedLimit }) : null;
  return { required: units, full };
}

function funding(required, paid) {
  return required === null ? null : difference(paid, required, "paid places").missing;
}

function room({ registered, seats }) {
  return difference(seats, registered, "places").delta;
}

// Hold a copy for this session. A second comparison always starts from the original.
function review(input) {
  fields(input, ["scope", ...inputs]);
  scope(input.scope);
  validateWorkshop(input);
  const original = { ...input };
  const { required, full } = costs(original);
  const before = Object.freeze({ required, missing: funding(required, original.paid), free: room(original) });
  function compare(changes) {
    fields(changes, inputs);
    const current = { ...original, ...changes };
    validateWorkshop(current);
    const changed = inputs.filter(key => current[key] !== original[key]);
    const affects = (...keys) => keys.some(k => changed.includes(k));
    const after = { ...before }, rerun = [], reconsider = [];
    const newCosts = affects("fixed", "variable", "price");
    const projection = newCosts || affects("seats") ? costs(current) : null;
    if (newCosts) {
      after.required = projection.required;
      rerun.push("threshold");
    }
    if (after.required !== before.required || affects("paid")) {
      after.missing = funding(after.required, current.paid);
      rerun.push("funding");
      if (after.missing !== before.missing) reconsider.push("funding");
    }
    if (affects("registered", "seats")) {
      after.free = room(current);
      rerun.push("places");
      if (after.free !== before.free) reconsider.push("places");
    }
    const updated = projection ? projection.full : full;
    const flips = full && updated ? (full.balance >= 0) !== (updated.balance >= 0) : null;
    const atCapacity = { before: full, after: updated, recalculated: Boolean(projection), flips };
    return { before, after, changed, rerun, reconsider, atCapacity, approved: false };
  }
  return Object.freeze({ before, compare });
}

export const worksheets = Object.freeze({ order, rule, review });
