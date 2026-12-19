/*
 * drone.js — the drone design problem for MAP-Elites.
 *
 * A drone design is 5 numbers. A simple physics model (textbook rotor
 * "momentum theory") turns it into mass, agility and flight time.
 *
 * Genome      : arms (3, 4, 6, 8), arm length, propeller diameter, motor thrust, battery size
 * Valid       : propellers don't overlap each other or the body, and it can lift itself with margin
 * Descriptors : [total mass, thrust-to-weight ratio]   -> a 10 x 10 grid
 * Fitness     : hover flight time in minutes (more is better)
 *
 * Every drone carries the same 200 g payload (a camera).
 */
(function (root) {
  'use strict';

  const ARM_OPTIONS = [3, 4, 6, 8];
  const RANGE = {
    armLength: [0.10, 0.50],   // m, centre to motor
    prop: [0.08, 0.45],        // m, propeller diameter
    motor: [3, 25],            // N, max thrust of one motor
    battery: [1000, 10000],    // mAh at 14.8 V (4 cells)
  };
  const PHYS = {
    g: 9.81, rho: 1.225,       // gravity, air density
    voltage: 14.8, usable: 0.8, efficiency: 0.5,
    payload: 0.2, body: 0.15,  // kg
    armMassPerM: 0.1,          // kg per metre of arm
    motorBase: 0.02, motorPerN: 0.006,   // motor mass = base + perN * thrust
    batteryPerMah: 0.0001,     // kg per mAh (5000 mAh = 0.5 kg)
    minTW: 1.2,                // below this a drone can't climb or steer safely
  };
  const MASS_RANGE = [0.3, 3.0], TW_RANGE = [1.2, 6.0];
  const GRID = [10, 10];

  const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);
  const uniform = (rng, [lo, hi]) => lo + rng() * (hi - lo);
  function gaussian(rng) {
    let u = 0;
    while (u === 0) u = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
  }

  function randomDrone(rng) {
    return {
      arms: ARM_OPTIONS[Math.floor(rng() * ARM_OPTIONS.length)],
      armLength: uniform(rng, RANGE.armLength),
      prop: uniform(rng, RANGE.prop),
      motor: uniform(rng, RANGE.motor),
      battery: uniform(rng, RANGE.battery),
    };
  }

  /** Each number gets a small gaussian nudge with 40% chance (size = 8% of its range); 10% chance to change the arm count. */
  function mutateDrone(g, rng) {
    const d = { ...g };
    for (const key of Object.keys(RANGE)) {
      if (rng() < 0.4) {
        const [lo, hi] = RANGE[key];
        d[key] = clamp(d[key] + gaussian(rng) * 0.08 * (hi - lo), lo, hi);
      }
    }
    if (rng() < 0.1) d.arms = ARM_OPTIONS[Math.floor(rng() * ARM_OPTIONS.length)];
    return d;
  }

  /** The physics: everything the page shows about a design. */
  function analyse(d) {
    const motorMass = PHYS.motorBase + PHYS.motorPerN * d.motor;
    const batteryMass = PHYS.batteryPerMah * d.battery;
    const frameMass = PHYS.body + d.arms * d.armLength * PHYS.armMassPerM;
    const mass = frameMass + d.arms * motorMass + batteryMass + PHYS.payload;
    const weight = mass * PHYS.g;
    const tw = (d.arms * d.motor) / weight;

    // Geometry: neighbouring rotors are 2 L sin(pi / n) apart; props must fit with a 5% gap.
    const spacing = 2 * d.armLength * Math.sin(Math.PI / d.arms);
    const propsFit = d.prop * 1.05 <= spacing;
    const clearsBody = d.armLength >= d.prop / 2 + 0.05;

    // Hover power from momentum theory: P = T^1.5 / sqrt(2 rho A), divided by efficiency.
    const thrustEach = weight / d.arms;
    const area = Math.PI * d.prop * d.prop / 4;
    const powerEach = Math.pow(thrustEach, 1.5) / Math.sqrt(2 * PHYS.rho * area) / PHYS.efficiency;
    const power = powerEach * d.arms;
    const energyWh = (d.battery / 1000) * PHYS.voltage * PHYS.usable;
    const minutes = (energyWh / power) * 60;

    let problem = null;
    if (!propsFit) problem = 'propellers overlap';
    else if (!clearsBody) problem = 'propellers hit the body';
    else if (tw < PHYS.minTW) problem = 'too weak to lift itself with margin';

    return { mass, tw, minutes, power, spacing, motorMass, batteryMass, frameMass, problem };
  }

  function evaluateDrone(d) {
    const a = analyse(d);
    const norm = (v, [lo, hi]) => clamp((v - lo) / (hi - lo), 0, 1);
    return {
      valid: !a.problem,
      fitness: a.minutes,
      descriptors: [norm(a.mass, MASS_RANGE), norm(a.tw, TW_RANGE)],
      details: { mass: a.mass, tw: a.tw, minutes: a.minutes, power: a.power },
    };
  }

  const api = { GRID, RANGE, PHYS, MASS_RANGE, TW_RANGE, ARM_OPTIONS, randomDrone, mutateDrone, evaluateDrone, analyse };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Drone = api;
})(typeof self !== 'undefined' ? self : this);
