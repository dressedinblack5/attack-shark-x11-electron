import { byProductId } from './profiles/index.js';
import type { DeviceModel } from './types.js';

export interface HotplugDevice {
	mode: number;
	model: DeviceModel;
}

export function deviceFromProductId(productId: number): HotplugDevice | null {
	const profile = byProductId(productId);
	return profile ? { mode: productId, model: profile.id } : null;
}
