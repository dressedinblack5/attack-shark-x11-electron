import { ConnectionMode, type DeviceModel } from './types.js';

export interface HotplugDevice {
	mode: ConnectionMode;
	model: DeviceModel;
}

export function deviceFromProductId(productId: number): HotplugDevice | null {
	if (productId === ConnectionMode.R1Wired) {
		return { mode: productId, model: 'R1' };
	}
	if (productId === ConnectionMode.Adapter || productId === ConnectionMode.Wired) {
		return { mode: productId, model: 'X11' };
	}
	return null;
}
