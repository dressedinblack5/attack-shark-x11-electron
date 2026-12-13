import { R1_DEFAULT_DPI_VALUES } from '../protocols/DpiBuilder.js';
import type { DeviceModel } from '../types.js';

/** USB vendor ID shared by every supported Attack Shark device. */
export const VENDOR_ID = 0x1d57;

/** How the mouse is physically attached. */
export type DeviceTransport = 'wireless' | 'wired';

/** Feature flags exposed to the renderer over IPC. */
export interface DeviceCapabilities {
	dpi: boolean;
	pollingRate: boolean;
	battery: boolean;
	rgb: boolean;
	macros: boolean;
	buttonRemap: boolean;
	lightMode: boolean;
	ledSpeed: boolean;
	sleepTime: boolean;
	deepSleepTime: boolean;
	keyResponse: boolean;
	rippleControl: boolean;
	angleSnap: boolean;
}

export interface BatteryProfile {
	/** Interrupt endpoint carrying battery reports. */
	endpoint: number;
	/** Report header to match, or null to accept any interrupt frame. */
	headerPrefix: Buffer | null;
	/** Reads the battery percentage out of a matched frame. */
	extractValue: (data: Buffer) => number;
}

/**
 * Everything that varies between supported mice. One entry per (model, transport);
 * a new device is a new entry, never a new branch.
 */
export interface DeviceProfile {
	id: DeviceModel;
	transport: DeviceTransport;
	productId: number;
	naming: { manufacturer: string; product: string };
	/** HID interface that accepts the 0x03xx feature reports. */
	interfaceNumber: number;
	battery: BatteryProfile;
	caps: DeviceCapabilities;
	dpiDefaults: [number, number, number, number, number, number];
}

const X11_CAPS: DeviceCapabilities = {
	dpi: true,
	pollingRate: true,
	battery: true,
	rgb: true,
	macros: true,
	buttonRemap: true,
	lightMode: true,
	ledSpeed: true,
	sleepTime: true,
	deepSleepTime: true,
	keyResponse: true,
	rippleControl: true,
	angleSnap: true,
};

const R1_CAPS: DeviceCapabilities = {
	...X11_CAPS,
	rgb: false,
	macros: false,
	buttonRemap: false,
	lightMode: false,
	ledSpeed: false,
};

const X11_DPI_DEFAULTS: [number, number, number, number, number, number] = [800, 1600, 2400, 3200, 5000, 22000];

export const X11_BATTERY: BatteryProfile = {
	endpoint: 3,
	headerPrefix: Buffer.from([0x03, 0x55, 0x40, 0x01]),
	extractValue: (data: Buffer): number => data[4] ?? 0,
};

const R1_BATTERY: BatteryProfile = {
	endpoint: 3,
	headerPrefix: Buffer.from([0x03, 0x10, 0x40]),
	extractValue: (data: Buffer): number => (data[4] ?? 0) * 10,
};

const X11_WIRELESS: DeviceProfile = {
	id: 'X11',
	transport: 'wireless',
	productId: 0xfa60,
	naming: { manufacturer: 'Beken', product: 'Attack Shark X11' },
	interfaceNumber: 0x02,
	battery: X11_BATTERY,
	caps: X11_CAPS,
	dpiDefaults: X11_DPI_DEFAULTS,
};

const X11_WIRED: DeviceProfile = {
	...X11_WIRELESS,
	transport: 'wired',
	productId: 0xfa55,
};

const R1_WIRELESS: DeviceProfile = {
	id: 'R1',
	transport: 'wireless',
	productId: 0xfa60,
	naming: { manufacturer: 'Beken', product: 'Attack Shark R1' },
	interfaceNumber: 0x02,
	battery: R1_BATTERY,
	caps: R1_CAPS,
	dpiDefaults: R1_DEFAULT_DPI_VALUES,
};

const R1_WIRED: DeviceProfile = {
	...R1_WIRELESS,
	transport: 'wired',
	productId: 0xfa61,
};

export const PROFILES: readonly DeviceProfile[] = [X11_WIRELESS, X11_WIRED, R1_WIRELESS, R1_WIRED];

/** Product IDs the app knows how to talk to, in detection order. */
export const KNOWN_PRODUCT_IDS: readonly number[] = [...new Set(PROFILES.map((p) => p.productId))];

export function byProductId(productId: number): DeviceProfile | null {
	return PROFILES.find((p) => p.productId === productId) ?? null;
}

/** Exact (model, product ID) pair wins; otherwise the model wins over the product ID. */
export function resolveProfile(productId: number, model: DeviceModel): DeviceProfile {
	return (
		PROFILES.find((p) => p.id === model && p.productId === productId) ??
		PROFILES.find((p) => p.id === model) ??
		byProductId(productId) ??
		X11_WIRELESS
	);
}

/** Capabilities for a model, regardless of how it is attached. */
export function capabilitiesFor(model: DeviceModel): DeviceCapabilities {
	return PROFILES.find((p) => p.id === model)?.caps ?? X11_CAPS;
}

/** True when the model has an implemented profile (X11 and R1 today). */
export function isKnownModel(value: unknown): value is DeviceModel {
	return PROFILES.some((p) => p.id === value);
}
