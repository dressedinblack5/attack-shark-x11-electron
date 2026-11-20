import { describe, expect, it } from 'bun:test';
import { ConnectionMode } from '../src/main/driver/index.js';
import { deviceFromProductId } from '../src/main/driver/hotplug.js';

describe('deviceFromProductId', () => {
	it('maps the wireless dongle to an X11 adapter', () => {
		expect(deviceFromProductId(ConnectionMode.Adapter)).toEqual({
			mode: ConnectionMode.Adapter,
			model: 'X11',
		});
	});

	it('maps X11 wired and R1 wired to their models', () => {
		expect(deviceFromProductId(ConnectionMode.Wired)).toEqual({
			mode: ConnectionMode.Wired,
			model: 'X11',
		});
		expect(deviceFromProductId(ConnectionMode.R1Wired)).toEqual({
			mode: ConnectionMode.R1Wired,
			model: 'R1',
		});
	});

	it('ignores unknown product IDs', () => {
		expect(deviceFromProductId(0x1234)).toBeNull();
	});
});
