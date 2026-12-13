import { describe, expect, it } from 'bun:test';

import {
	byProductId,
	capabilitiesFor,
	isKnownModel,
	KNOWN_PRODUCT_IDS,
	PROFILES,
	resolveProfile,
} from '../src/main/driver/profiles/index.js';
import { DPI_STEP_MAP } from '../src/main/driver/tables/dpi-map.js';

describe('device profiles', () => {
	it('has four profiles with unique id:transport pairs', () => {
		expect(PROFILES).toHaveLength(4);
		const keys = PROFILES.map((profile) => `${profile.id}:${profile.transport}`);
		expect(new Set(keys).size).toBe(PROFILES.length);
	});

	it('lists the known product IDs without duplicates', () => {
		expect(KNOWN_PRODUCT_IDS).toEqual([0xfa60, 0xfa55, 0xfa61]);
		expect(new Set(KNOWN_PRODUCT_IDS).size).toBe(KNOWN_PRODUCT_IDS.length);
	});

	it('looks profiles up by product ID', () => {
		expect(byProductId(0xfa60)?.id).toBe('X11');
		expect(byProductId(0xfa55)?.id).toBe('X11');
		expect(byProductId(0xfa61)?.id).toBe('R1');
		expect(byProductId(0x1234)).toBeNull();
	});

	it('resolves the transport from the product ID', () => {
		expect(resolveProfile(0xfa60, 'X11').transport).toBe('wireless');
		expect(resolveProfile(0xfa55, 'X11').transport).toBe('wired');
		expect(resolveProfile(0xfa61, 'R1').transport).toBe('wired');
	});

	it('lets the model win over a shared product ID', () => {
		expect(resolveProfile(0xfa60, 'R1').id).toBe('R1');
	});

	it('frames X11 wireless battery reports', () => {
		const battery = resolveProfile(0xfa60, 'X11').battery;
		expect(battery.headerPrefix).toEqual(Buffer.from([0x03, 0x55, 0x40, 0x01]));
		expect(battery.extractValue(Buffer.from([0, 0, 0, 0, 50]))).toBe(50);
	});

	it('frames R1 wireless battery reports', () => {
		const battery = resolveProfile(0xfa60, 'R1').battery;
		expect(battery.headerPrefix).toEqual(Buffer.from([0x03, 0x10, 0x40]));
		expect(battery.extractValue(Buffer.from([0, 0, 0, 0, 5]))).toBe(50);
	});

	it('reports capabilities per model, falling back to X11', () => {
		const x11 = capabilitiesFor('X11');
		expect(x11.macros).toBe(true);
		expect(x11.rgb).toBe(true);
		expect(x11.buttonRemap).toBe(true);
		expect(x11.lightMode).toBe(true);
		expect(x11.ledSpeed).toBe(true);

		const r1 = capabilitiesFor('R1');
		expect(r1.macros).toBe(false);
		expect(r1.rgb).toBe(false);
		expect(r1.buttonRemap).toBe(false);
		expect(r1.lightMode).toBe(false);
		expect(r1.ledSpeed).toBe(false);

		expect(capabilitiesFor('X11SE').macros).toBe(true);
	});

	it('recognises only implemented models', () => {
		expect(isKnownModel('X11')).toBe(true);
		expect(isKnownModel('R1')).toBe(true);
		expect(isKnownModel('X11SE')).toBe(false);
		expect(isKnownModel('nope')).toBe(false);
	});

	it('has six encodable default DPI stages', () => {
		const encodable = Object.keys(DPI_STEP_MAP).map(Number);
		for (const profile of PROFILES) {
			expect(profile.dpiDefaults).toHaveLength(6);
			for (const dpi of profile.dpiDefaults) {
				expect(encodable.some((key) => key >= dpi)).toBe(true);
			}
		}
	});

	it('shares the interface number and battery endpoint', () => {
		for (const profile of PROFILES) {
			expect(profile.interfaceNumber).toBe(0x02);
			expect(profile.battery.endpoint).toBe(3);
		}
	});

	it('names every profile after its model', () => {
		for (const profile of PROFILES) {
			const expected = profile.id === 'X11' ? 'Attack Shark X11' : 'Attack Shark R1';
			expect(profile.naming.product).toBe(expected);
		}
	});
});
