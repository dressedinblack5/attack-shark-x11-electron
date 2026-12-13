import { usb } from 'usb';
import { EventEmitter } from 'node:events';
import { DeviceError, DriverError, InterfaceError, TimeoutError } from '../errors.js';
import { CustomMacroBuilder, type CustomMacroBuilderOptions } from '../protocols/CustomMacroBuilder.js';
import { DpiBuilder, type DpiBuilderOptions } from '../protocols/DpiBuilder.js';
import { type MacroBuilderOptions, MacrosBuilder } from '../protocols/MacrosBuilder.js';
import {
	PollingRateBuilder,
	type Rate,
	type PollingRateBuilder as PollingRateBuilderType,
} from '../protocols/PollingRateBuilder.js';
import { UserPreferencesBuilder, type UserPreferencesBuilderOptions } from '../protocols/UserPreferencesBuilder.js';
import { MacroMode } from '../../../shared/macro-types.js';
import {
	Button,
	ConnectionMode,
	type ControlTransferIn,
	type ControlTransferOptions,
	type ControlTransferOut,
	type DeviceModel,
	type Logger,
} from '../types.js';
const defaultLogger: Logger = {
	debug: (m, c) => {
		if (process.env['ASX_DEBUG'])
			console.debug({ time: new Date().toISOString(), level: 'debug', message: m, context: c });
	},
	info: (m, c) => console.info({ time: new Date().toISOString(), level: 'info', message: m, context: c }),
	warn: (m, c) => console.warn({ time: new Date().toISOString(), level: 'warn', message: m, context: c }),
	error: (m, c) => console.error({ time: new Date().toISOString(), level: 'error', message: m, context: c }),
};
import { BatteryMonitor, type BatteryMonitorConfig } from './BatteryMonitor.js';
import { resolveProfile, VENDOR_ID, type DeviceProfile, type DeviceTransport } from '../profiles/index.js';

type USBRequestType = 'standard' | 'class' | 'vendor';
type USBRecipient = 'device' | 'interface' | 'endpoint' | 'other';

interface USBControlTransferParameters {
	requestType: USBRequestType;
	recipient: USBRecipient;
	request: number;
	value: number;
	index: number;
}

interface UsbDeviceLike {
	vendorId: number;
	productId: number;
	deviceVersionMajor: number;
	deviceVersionMinor: number;
	deviceVersionSubminor: number;
	serialNumber?: string | null;
	configurations: Array<{ configurationValue: number; interfaces: Array<{ interfaceNumber: number }> }>;
	opened: boolean;
	open(): Promise<void>;
	close(): Promise<void>;
	claimInterface(interfaceNumber: number): Promise<void>;
	releaseInterface(interfaceNumber: number): Promise<void>;
	selectConfiguration(configurationValue: number): Promise<void>;
	detachKernelDriver(interfaceNumber: number): Promise<void>;
	attachKernelDriver(interfaceNumber: number): Promise<void>;
	controlTransferIn?(setup: USBControlTransferParameters, length: number): Promise<unknown>;
	controlTransferOut?(setup: USBControlTransferParameters, data?: BufferSource): Promise<unknown>;
	nativeControlTransferIn(
		setup: USBControlTransferParameters,
		timeout: number,
		length: number,
	): Promise<Uint8Array | null>;
	nativeControlTransferOut(
		setup: USBControlTransferParameters,
		timeout: number,
		data?: Uint8Array | null,
	): Promise<number>;
	nativeTransferIn(endpointNumber: number, timeout: number, length: number): Promise<Uint8Array | null>;
	nativeTransferOut(endpointNumber: number, timeout: number, data: Uint8Array): Promise<number>;
}

const CONTROL_TRANSFER_TIMEOUT = 1000;

const REQUEST_TYPES = ['standard', 'class', 'vendor'] as const;
const RECIPIENTS = ['device', 'interface', 'endpoint', 'other'] as const;

function parseBmRequestType(bmRequestType: number): {
	requestType: USBRequestType;
	recipient: USBRecipient;
	isIn: boolean;
} {
	const direction = (bmRequestType >> 7) & 1;
	const type = (bmRequestType >> 5) & 0x3;
	const recipient = bmRequestType & 0x1f;

	return {
		requestType: REQUEST_TYPES[type] ?? 'vendor',
		recipient: (RECIPIENTS[recipient] as USBRecipient) ?? 'interface',
		isIn: direction === 1,
	};
}

export interface AttackSharkX11Events {
	batteryChange: [battery: number];
	error: [error: Error];
}

export class AttackSharkX11 extends EventEmitter<AttackSharkX11Events> {
	public readonly productId: number;
	device!: UsbDeviceLike;
	public readonly delayMs: number;
	private isDeviceOpen: boolean = false;
	private lastBattery: number = -1;
	private logger: Logger;
	private batteryMonitor: BatteryMonitor | null = null;
	private cachedUserPreferences: UserPreferencesBuilderOptions | null = null;
	private cachedVendorId = '';
	private cachedProductId = '';
	private cachedBcdDevice = '';
	private cachedInterfaceCount = 0;
	private cachedSerialNumber = 'N/A';
	private detachedKernelDriver = false;
	private readonly deviceModel: DeviceModel;
	private readonly profile: DeviceProfile;

	constructor(options: {
		connectionMode: ConnectionMode;
		logger?: Logger;
		delayMs?: number;
		deviceModel?: DeviceModel;
	}) {
		super();
		if (!options.connectionMode) {
			throw new DriverError('The type of connection was not specified');
		}

		this.logger = options.logger ?? defaultLogger;
		this.delayMs = options.delayMs ?? 250;
		this.productId = options.connectionMode;
		this.deviceModel = options.deviceModel ?? 'X11';
		this.profile = resolveProfile(this.productId, this.deviceModel);
	}

	get connectionMode(): ConnectionMode {
		return this.productId as ConnectionMode;
	}

	get transport(): DeviceTransport {
		return this.profile.transport;
	}

	async open(): Promise<void> {
		this.logger.info(
			`Searching for USB device VID:${VENDOR_ID.toString(16)} PID:${this.productId.toString(16)}...`,
		);

		const device = await usb.findDeviceByIds(VENDOR_ID, this.productId);

		if (!device) {
			throw new DeviceError(`Device with idProduct ${this.productId} not found`);
		}

		this.device = device;

		this.logger.info(`Opening USB device VID:${VENDOR_ID.toString(16)} PID:${this.productId.toString(16)}...`);

		try {
			await device.open();
		} catch (e: unknown) {
			const error = e instanceof Error ? e : new Error(String(e));
			this.logger.error('Failed to open USB device', error);
			throw new DeviceError(
				`An unexpected error occurred while trying to open device ${this.connectionMode}. ${error.message}`,
				{
					cause: error,
				},
			);
		}

		if (process.platform === 'linux') {
			try {
				await device.detachKernelDriver(this.profile.interfaceNumber);
				this.detachedKernelDriver = true;
				this.logger.info('Detaching kernel driver...');
			} catch {
				// Kernel driver may not be active — that's fine
			}
		}

		if (device.configurations && device.configurations.length > 0) {
			const firstConfig = device.configurations[0];
			if (firstConfig) {
				try {
					await device.selectConfiguration(firstConfig.configurationValue);
				} catch (e: unknown) {
					const error = e instanceof Error ? e : new Error(String(e));
					this.logger.warn(`selectConfiguration failed (may already be configured): ${error.message}`);
				}
			}
		}

		try {
			this.logger.info(`Claiming interface ${this.profile.interfaceNumber}...`);
			await device.claimInterface(this.profile.interfaceNumber);
		} catch (e: unknown) {
			const error = e instanceof Error ? e : new Error(String(e));
			if (error.message.includes('LIBUSB_ERROR_BUSY')) {
				this.logger.warn(
					`Interface ${this.profile.interfaceNumber} is already claimed. Attempting to continue...`,
				);
			} else if (error.message.includes('incompatible driver')) {
				const msg = `Could not claim interface ${this.profile.interfaceNumber}. An incompatible driver (e.g., Windows HID) is installed. Please use Zadig (https://zadig.akeo.ie/) to replace the driver with 'WinUSB' for this device.`;
				this.logger.error(msg, error);
				throw new InterfaceError(msg, this.profile.interfaceNumber, { cause: error });
			} else {
				this.logger.error(`Could not claim interface ${this.profile.interfaceNumber}`, error);
				throw new InterfaceError(
					`Could not claim interface ${this.profile.interfaceNumber}. ${error.message}`,
					this.profile.interfaceNumber,
					{ cause: error },
				);
			}
		}

		this.isDeviceOpen = true;

		this.cachedVendorId = `0x${this.device.vendorId.toString(16).padStart(4, '0')}`;
		this.cachedProductId = `0x${this.device.productId.toString(16).padStart(4, '0')}`;
		this.cachedBcdDevice = `${this.device.deviceVersionMajor}.${this.device.deviceVersionMinor}`;
		this.cachedInterfaceCount = (this.device.configurations ?? []).reduce(
			(total, config) => total + (config.interfaces?.length ?? 0),
			0,
		);
		// Read serial once here: the getter borrows the device mutably, which collides with the battery poller.
		try {
			this.cachedSerialNumber = this.device.serialNumber ?? 'N/A';
		} catch {
			this.cachedSerialNumber = 'N/A';
		}

		const batteryConfig: BatteryMonitorConfig = {
			headerPrefix: this.profile.battery.headerPrefix,
			extractValue: this.profile.battery.extractValue,
		};

		this.batteryMonitor = new BatteryMonitor(
			this.device,
			this.profile.battery.endpoint,
			() => this.connectionMode,
			this.logger,
			() => this.isDeviceOpen,
			batteryConfig,
		);

		this.batteryMonitor.on('batteryChange', (level) => {
			this.lastBattery = level;
			this.emit('batteryChange', level);
		});

		this.batteryMonitor.on('error', (err) => {
			this.emit('error', err);
		});

		this.batteryMonitor.setupListeners();
		if (this.profile.transport === 'wireless') {
			this.batteryMonitor.startPolling();
		}
		this.logger.info('Device ready.');
	}

	async close(): Promise<void> {
		if (!this.isDeviceOpen) return;

		this.logger.info('Closing driver and releasing resources...');
		this.removeAllListeners();

		if (this.batteryMonitor) {
			await this.batteryMonitor.destroy();
		}

		try {
			this.logger.info(`Releasing interface ${this.profile.interfaceNumber}...`);
			await this.device.releaseInterface(this.profile.interfaceNumber);
		} catch (e) {
			this.logger.error('Failed to release interface', e);
		}

		if (process.platform === 'linux' && this.detachedKernelDriver) {
			try {
				this.logger.info('Re-attaching kernel driver...');
				await this.device.attachKernelDriver(this.profile.interfaceNumber);
			} catch (e) {
				this.logger.warn('Failed to re-attach kernel driver', e);
			}
			this.detachedKernelDriver = false;
		}

		try {
			this.logger.info('Closing USB device...');
			await this.device.close();
		} catch (e: unknown) {
			const error = e instanceof Error ? e : new Error(String(e));
			if (error.message.includes('pending request')) {
				this.logger.warn('Device had pending requests during close. This is common on app exit.');
			} else {
				this.logger.error('Error while closing device', error);
			}
		}

		this.isDeviceOpen = false;
		this.logger.info('Driver closed.');
	}

	checkIsOpen(): void {
		if (!this.isDeviceOpen) throw new DriverError('You have to open the device first');
	}

	controlTransfer(options: ControlTransferIn): Promise<Buffer>;
	controlTransfer(options: ControlTransferOut): Promise<number>;
	controlTransfer(options: ControlTransferOptions): Promise<number | Buffer>;
	async controlTransfer(options: ControlTransferOptions): Promise<number | Buffer> {
		this.checkIsOpen();

		const { requestType, recipient, isIn } = parseBmRequestType(options.bmRequestType);
		const setup: USBControlTransferParameters = {
			requestType,
			recipient,
			request: options.bRequest,
			value: options.wValue,
			index: options.wIndex,
		};

		let result: number | Buffer;

		this.logger.debug('controlTransfer', {
			direction: isIn ? 'IN' : 'OUT',
			request: setup.request,
			value: `0x${setup.value.toString(16)}`,
			index: setup.index,
			data: Buffer.isBuffer(options.data) ? options.data.toString('hex') : options.data,
		});

		if (isIn) {
			const length = typeof options.data === 'number' ? options.data : 0;
			const data = await this.device.nativeControlTransferIn(setup, CONTROL_TRANSFER_TIMEOUT, length);
			result = data ? Buffer.from(data) : Buffer.alloc(0);
		} else {
			const data = options.data instanceof Buffer ? new Uint8Array(options.data) : undefined;
			const bytesWritten = await this.device.nativeControlTransferOut(setup, CONTROL_TRANSFER_TIMEOUT, data);
			result = bytesWritten;
		}

		if (Buffer.isBuffer(options.data)) {
			await new Promise((r) => setTimeout(r, this.delayMs));
		}

		return result;
	}

	private sendBuilder(builder: {
		build(mode: ConnectionMode): Buffer;
		bmRequestType: number;
		bRequest: number;
		wValue: number;
		wIndex: number;
	}): Promise<number> {
		return this.controlTransfer({
			data: builder.build(this.connectionMode),
			bmRequestType: builder.bmRequestType,
			bRequest: builder.bRequest,
			wValue: builder.wValue,
			wIndex: builder.wIndex,
		} as ControlTransferOut) as Promise<number>;
	}

	getBatteryLevel(timeoutMs = 1000): Promise<number> {
		this.checkIsOpen();

		if (this.connectionMode === ConnectionMode.Wired || this.connectionMode === ConnectionMode.R1Wired) {
			return Promise.resolve(-1);
		}

		if (this.batteryMonitor && !this.batteryMonitor.isPolling) {
			return Promise.resolve(-1);
		}

		return new Promise((resolve, reject) => {
			if (this.lastBattery !== -1 && this.lastBattery <= 100) {
				resolve(this.lastBattery);
				return;
			}

			let finished = false;

			const cleanup = (): void => {
				if (finished) return;
				finished = true;
				clearTimeout(timeout);
				this.removeListener('batteryChange', handleBattery);
			};

			const handleBattery = (battery: number): void => {
				if (finished) return;
				if (battery <= 100) {
					cleanup();
					resolve(battery);
				}
			};

			const timeout = setTimeout(() => {
				cleanup();
				reject(new TimeoutError('Timeout waiting for battery report'));
			}, timeoutMs);

			this.on('batteryChange', handleBattery);
		});
	}

	onBatteryChange(listener: (battery: number) => void): () => void {
		this.checkIsOpen();
		this.on('batteryChange', listener);
		return () => {
			this.removeListener('batteryChange', listener);
		};
	}

	setDpi(options: DpiBuilder | DpiBuilderOptions): Promise<number> {
		this.checkIsOpen();
		const builder = options instanceof DpiBuilder ? options : new DpiBuilder(options);
		return this.sendBuilder(builder);
	}

	setPollingRate(rate: Rate | PollingRateBuilderType): Promise<number> {
		this.checkIsOpen();
		const builder = rate instanceof PollingRateBuilder ? rate : new PollingRateBuilder().setRate(rate);
		return this.sendBuilder(builder);
	}

	setUserPreferences(options: UserPreferencesBuilder | UserPreferencesBuilderOptions): Promise<number> {
		this.checkIsOpen();
		const builder = options instanceof UserPreferencesBuilder ? options : new UserPreferencesBuilder(options);
		if (!(options instanceof UserPreferencesBuilder)) {
			this.cachedUserPreferences = { ...options };
		}
		return this.sendBuilder(builder);
	}

	getCachedUserPreferences(): UserPreferencesBuilderOptions | null {
		return this.cachedUserPreferences;
	}

	setMacro(config: MacroBuilderOptions | MacrosBuilder): Promise<number> {
		this.checkIsOpen();
		const builder = config instanceof MacrosBuilder ? config : new MacrosBuilder(config);
		return this.sendBuilder(builder);
	}

	async setCustomMacro(
		optionsOrPackets: CustomMacroBuilder | CustomMacroBuilderOptions | [Buffer, Buffer, Buffer, Buffer],
	): Promise<void> {
		this.checkIsOpen();

		let packets: Buffer[];
		let bmRequestType = 0x21;
		let bRequest = 0x09;
		let wValue = 0x0309;
		let wIndex = 2;

		if (Array.isArray(optionsOrPackets)) {
			packets = optionsOrPackets;
		} else {
			const builder =
				optionsOrPackets instanceof CustomMacroBuilder
					? optionsOrPackets
					: new CustomMacroBuilder(optionsOrPackets);
			packets = builder.build(this.connectionMode);
			bmRequestType = builder.bmRequestType;
			bRequest = builder.bRequest;
			wValue = builder.wValue;
			wIndex = builder.wIndex;
		}

		// First packet: macro definition (wValue 0x0308)
		const firstPacket = packets[0];
		if (!firstPacket) throw new DriverError('No packets provided');
		await this.controlTransfer({
			data: firstPacket,
			bmRequestType: 0x21,
			bRequest: 0x09,
			wValue: 0x0308,
			wIndex: 2,
		} as ControlTransferOut);

		// Remaining packets: macro data pages
		for (let i = 1; i < packets.length; i++) {
			const packet = packets[i];
			if (!packet) continue;
			await this.controlTransfer({
				data: packet,
				bmRequestType,
				bRequest,
				wValue,
				wIndex,
			} as ControlTransferOut);
		}
	}

	sendInternalStateResetReportBuilder(): Promise<number> {
		this.checkIsOpen();
		const buffer =
			this.connectionMode === ConnectionMode.Wired
				? Buffer.from([0x0c, 0x0a, 0x01, 0xfe, 0x01, 0xfe])
				: Buffer.from([0x0c, 0x0a, 0x01, 0xfe, 0x01, 0xfe, 0x00, 0x00, 0x00, 0x00]);
		return this.controlTransfer({
			data: buffer,
			bmRequestType: 0x21,
			bRequest: 0x09,
			wValue: 0x030c,
			wIndex: 2,
		} as ControlTransferOut) as Promise<number>;
	}

	resetPollingRate(): Promise<number> {
		this.checkIsOpen();
		return this.sendBuilder(new PollingRateBuilder());
	}

	resetDpi(): Promise<number> {
		this.checkIsOpen();
		return this.sendBuilder(new DpiBuilder({ dpiValues: this.profile.dpiDefaults }));
	}

	resetMacro(): Promise<number> {
		this.checkIsOpen();
		return this.sendBuilder(new MacrosBuilder());
	}

	async resetCustomMacro(): Promise<void> {
		this.checkIsOpen();
		const builder = new CustomMacroBuilder({
			playOptions: {
				mode: MacroMode.THE_NUMBER_OF_TIME_TO_PLAY,
				times: 1,
			},
			targetButton: Button.BACKWARD,
			macroEvents: [],
		});
		await this.setCustomMacro(builder);
	}

	resetUserPreferences(): Promise<number> {
		this.checkIsOpen();
		const builder =
			this.deviceModel === 'R1' ? new UserPreferencesBuilder() : new UserPreferencesBuilder().setKeyResponse(8);
		return this.sendBuilder(builder);
	}

	async reset(): Promise<void> {
		this.checkIsOpen();
		if (this.deviceModel !== 'R1') {
			await this.sendInternalStateResetReportBuilder();
		}
		await this.resetDpi();
		await this.resetUserPreferences();
		await this.resetPollingRate();
		if (this.profile.caps.macros) {
			await this.resetMacro();
			await this.resetCustomMacro();
		}
	}

	getDeviceInfo(): {
		manufacturer: string;
		product: string;
		serialNumber: string;
		vendorId: string;
		productId: string;
		bcdDevice: string;
		connectionMode: string;
		interfaces: number;
	} {
		this.checkIsOpen();
		return {
			manufacturer: this.profile.naming.manufacturer,
			product: this.profile.naming.product,
			serialNumber: this.cachedSerialNumber,
			vendorId: this.cachedVendorId,
			productId: this.cachedProductId,
			bcdDevice: this.cachedBcdDevice,
			connectionMode: this.connectionMode === ConnectionMode.Adapter ? 'Wireless (2.4GHz)' : 'Wired (USB)',
			interfaces: this.cachedInterfaceCount,
		};
	}
}

export default AttackSharkX11;
