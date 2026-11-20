import { app, shell, BrowserWindow, ipcMain } from 'electron';
import { join } from 'path';
import { electronApp, optimizer, is } from '@electron-toolkit/utils';
import { AttackSharkX11 } from './driver/index.js';
import { deviceFromProductId } from './driver/hotplug.js';
import { ConnectionMode, type DeviceModel } from './driver/types.js';
import { DpiBuilder, type DpiBuilderOptions } from './driver/protocols/DpiBuilder.js';
import * as profileManager from './storage/profileManager.js';
import * as settingsManager from './storage/settingsManager.js';

import { CustomMacroBuilder, type CustomMacroBuilderOptions } from './driver/protocols/CustomMacroBuilder.js';
import type { Rate } from './driver/protocols/PollingRateBuilder.js';
import type { UserPreferencesBuilderOptions } from './driver/protocols/UserPreferencesBuilder.js';

import { MacrosBuilder, type MacroBuilderOptions } from './driver/protocols/MacrosBuilder.js';
import type { MacroMode } from '../shared/macro-types.js';
import { usb } from 'usb';

let driver: AttackSharkX11 | null = null;
let deviceModel: DeviceModel = 'X11';
let currentMacrosBuilder: MacrosBuilder | null = null;
// ... (in app.whenReady())

function createWindow(): void {
	// Create the browser window.
	const mainWindow = new BrowserWindow({
		width: 1125,
		height: 837,
		icon: join(__dirname, '../../assets/atackshark.png'),
		show: false,
		autoHideMenuBar: true,
		webPreferences: {
			preload: join(__dirname, '../preload/index.js'),
			sandbox: true,
			contextIsolation: true,
			nodeIntegration: false,
			webSecurity: true,
			allowRunningInsecureContent: false,
		},
	});

	mainWindow.on('ready-to-show', () => {
		mainWindow.show();
		if (is.dev) {
			mainWindow.webContents.openDevTools();
		}
	});

	mainWindow.webContents.setWindowOpenHandler((details) => {
		shell.openExternal(details.url);
		return { action: 'deny' };
	});

	// HMR for renderer base on electron-vite cli.
	// Load the remote URL for development or the local html file for production.
	if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
		mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL']);
	} else {
		mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
	}
}

// App lifecycle
app.whenReady().then(() => {
	// Set app user model id for windows
	electronApp.setAppUserModelId('com.attackshark.x11');

	usb.addEventListener('connect', (event) => {
		if (event.device.vendorId !== 0x1d57) return;
		const device = deviceFromProductId(event.device.productId);
		if (!device) return;
		BrowserWindow.getAllWindows().forEach((window) => {
			window.webContents.send('device-connected', device);
		});
	});

	// Default open or close DevTools by F12 in development
	// and ignore CommandOrControl + R in production.
	// see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
	app.on('browser-window-created', (_, window) => {
		optimizer.watchWindowShortcuts(window);
	});

	// IPC Handlers
	ipcMain.handle('connect-device', async (_, params: number | { model: DeviceModel; mode: number }) => {
		try {
			// Backward compat: old signature passes just a number
			let model: DeviceModel = 'X11';
			let mode: number;
			if (typeof params === 'number') {
				mode = params;
			} else {
				model = params.model;
				mode = params.mode;
			}

			const oldDriver = driver;

			const newDriver = new AttackSharkX11({ connectionMode: mode as ConnectionMode, deviceModel: model });

			await newDriver.open();

			newDriver.on('batteryChange', (level) => {
				const windows = BrowserWindow.getAllWindows();
				windows.forEach((w) => w.webContents.send('battery-updated', level));
			});

			// eslint-disable-next-line require-atomic-updates
			driver = newDriver;
			deviceModel = model;

			if (oldDriver) {
				await oldDriver.close();
			}

			return { success: true };
		} catch (error: unknown) {
			const err = error instanceof Error ? error : new Error(String(error));
			console.error('Connection failed:', err);
			return { success: false, error: err.message };
		}
	});

	ipcMain.handle('get-battery', async () => {
		if (!driver) return -1;
		try {
			const level = await driver.getBatteryLevel();
			return level;
		} catch (err) {
			console.error('Failed to get battery:', err);
			return -1;
		}
	});

	ipcMain.handle('set-dpi', async (_, config: unknown) => {
		if (!driver) throw new Error('Device not connected');
		if (typeof config !== 'object' || config === null)
			throw new Error('Invalid DPI configuration: must be an object');
		const obj = config as Record<string, unknown>;
		const validated: DpiBuilderOptions = { ...DpiBuilder.DEFAULT_OPTIONS };
		if (obj['angleSnap'] !== undefined) {
			if (typeof obj['angleSnap'] !== 'boolean') throw new Error('Invalid angleSnap: must be a boolean');
			validated.angleSnap = obj['angleSnap'] as boolean;
		}
		if (obj['ripplerControl'] !== undefined) {
			if (typeof obj['ripplerControl'] !== 'boolean')
				throw new Error('Invalid ripplerControl: must be a boolean');
			validated.ripplerControl = obj['ripplerControl'] as boolean;
		}
		if (obj['dpiValues'] !== undefined) {
			const dpiValues = obj['dpiValues'];
			if (
				!Array.isArray(dpiValues) ||
				dpiValues.length !== 6 ||
				!dpiValues.every((v) => typeof v === 'number' && v > 0)
			)
				throw new Error('Invalid dpiValues: must be an array of 6 positive numbers');
			validated.dpiValues = dpiValues as [number, number, number, number, number, number];
		}
		if (obj['activeStage'] !== undefined) {
			const activeStage = obj['activeStage'] as number;
			if (![1, 2, 3, 4, 5, 6].includes(activeStage))
				throw new Error('Invalid activeStage: must be between 1 and 6');
			validated.activeStage = activeStage as 1 | 2 | 3 | 4 | 5 | 6;
		}
		const result = await driver.setDpi(validated);

		// Persist DPI config
		const settings = await settingsManager.getSettings();
		await settingsManager.saveSettings({ ...settings, dpiConfig: validated as Required<DpiBuilderOptions> });

		return result;
	});

	ipcMain.handle('set-polling-rate', (_, rate: number) => {
		if (!driver) throw new Error('Device not connected');
		return driver.setPollingRate(rate as Rate);
	});

	ipcMain.handle('set-user-preferences', (_, prefs: UserPreferencesBuilderOptions) => {
		if (!driver) throw new Error('Device not connected');
		const s = { ...prefs };
		if (typeof s.ledSpeed !== 'number' || s.ledSpeed < 1 || s.ledSpeed > 5) s.ledSpeed = 3;
		if (typeof s.deepSleepTime !== 'number' || s.deepSleepTime < 1 || s.deepSleepTime > 60) s.deepSleepTime = 10;
		if (typeof s.keyResponse !== 'number' || s.keyResponse < 4 || s.keyResponse > 50 || s.keyResponse % 2 !== 0)
			s.keyResponse = 8;
		if (typeof s.sleepTime !== 'number' || s.sleepTime < 0.5 || s.sleepTime > 30) s.sleepTime = 0.5;
		return driver.setUserPreferences(s);
	});

	ipcMain.handle('get-dpi', () => {
		if (!driver) throw new Error('Device not connected');

		const isWired =
			driver.connectionMode === ConnectionMode.Wired || driver.connectionMode === ConnectionMode.R1Wired;
		if (isWired) {
			return Buffer.alloc(0);
		}

		return driver.controlTransfer({
			bmRequestType: 0xa1,
			bRequest: 0x01,
			wValue: 0x0304,
			wIndex: 2,
			data: 56,
		});
	});

	ipcMain.handle('get-summary', async () => {
		if (!driver) throw new Error('Device not connected');

		try {
			const isWired =
				driver.connectionMode === ConnectionMode.Wired || driver.connectionMode === ConnectionMode.R1Wired;

			if (isWired) {
				if (deviceModel === 'R1') {
					const cached = driver.getCachedUserPreferences() as UserPreferencesBuilderOptions | null;
					if (!cached) return null;
					return {
						sleepTime: cached.sleepTime ?? 0.5,
						keyResponse: cached.keyResponse ?? 4,
						deepSleepTime: cached.deepSleepTime ?? 10,
					};
				}

				const cached = driver.getCachedUserPreferences() as UserPreferencesBuilderOptions | null;
				if (!cached) return null;
				return {
					lightMode: cached.lightMode ?? 0,
					ledSpeed: cached.ledSpeed ?? 3,
					rgb: cached.rgb ?? { r: 0, g: 0, b: 0 },
					sleepTime: cached.sleepTime ?? 0.5,
					keyResponse: cached.keyResponse ?? 4,
					deepSleepTime: cached.deepSleepTime ?? 10,
				};
			}

			const prefs = await driver.controlTransfer({
				bmRequestType: 0xa1,
				bRequest: 0x01,
				wValue: 0x0305,
				wIndex: 2,
				data: 15,
			});

			if (!prefs || prefs.length < 15) {
				console.warn('Device response too short for summary, got', prefs?.length, 'bytes');
				return null;
			}

			if (deviceModel === 'R1') {
				return {
					sleepTime: (prefs[9] ?? 1) / 2,
					keyResponse: prefs[10] ?? 4,
					deepSleepTime: Math.max(1, Math.min(60, Math.round(((prefs[5] ?? 0xa8) - 0x08) / 0x10))),
				};
			}

			const configByte = prefs[4] ?? 0;
			const hardwareSpeed = configByte & 0x0f;
			const ledSpeed = (6 - hardwareSpeed) as 1 | 2 | 3 | 4 | 5;

			return {
				lightMode: prefs[3] ?? 0,
				ledSpeed: ledSpeed >= 1 && ledSpeed <= 5 ? ledSpeed : 3,
				rgb: { r: prefs[6] ?? 0, g: prefs[7] ?? 0, b: prefs[8] ?? 0 },
				sleepTime: (prefs[9] ?? 1) / 2,
				keyResponse: prefs[10] ?? 4,
				deepSleepTime: Math.max(1, Math.min(60, Math.round(((prefs[5] ?? 0xa8) - 0x08) / 0x10))),
			};
		} catch (e) {
			console.error('Failed to fetch device summary:', e);
			return null;
		}
	});

	ipcMain.handle('get-device-info', () => {
		if (!driver) throw new Error('Device not connected');
		return driver.getDeviceInfo();
	});

	ipcMain.handle('reset-device', async () => {
		if (!driver) throw new Error('Device not connected');
		await driver.reset();
		return { success: true };
	});

	ipcMain.handle('set-macro', (_, config: MacroBuilderOptions) => {
		if (!driver) throw new Error('Device not connected');
		if (deviceModel === 'R1') throw new Error('Macros not supported on R1');
		return driver.setMacro(config);
	});

	ipcMain.handle('set-custom-macro', (_, options: CustomMacroBuilderOptions) => {
		if (!driver) throw new Error('Device not connected');
		if (deviceModel === 'R1') throw new Error('Macros not supported on R1');

		if (!currentMacrosBuilder) {
			currentMacrosBuilder = new MacrosBuilder();
		}

		const builder = new CustomMacroBuilder({
			...options,
			macrosBuilder: currentMacrosBuilder,
		});

		return driver.setCustomMacro(builder);
	});

	interface SendMacroEvent {
		keyCode: number;
		delayMs: number;
		isRelease: boolean;
	}

	ipcMain.handle(
		'send-custom-macro',
		(
			_,
			config: {
				targetButton: number;
				playOptions: { mode?: MacroMode; times?: number };
				events: SendMacroEvent[];
			},
		) => {
			if (!driver) throw new Error('Device not connected');
			if (deviceModel === 'R1') throw new Error('Macros not supported on R1');

			if (!currentMacrosBuilder) {
				currentMacrosBuilder = new MacrosBuilder();
			}

			const builder = new CustomMacroBuilder({
				targetButton: config.targetButton,
				playOptions: config.playOptions,
				macrosBuilder: currentMacrosBuilder,
			});

			for (const event of config.events) {
				builder.addEvent(event.keyCode, event.delayMs, event.isRelease);
			}

			return driver.setCustomMacro(builder);
		},
	);

	ipcMain.handle('get-device-model', () => deviceModel);

	ipcMain.handle('get-device-capabilities', () => {
		if (deviceModel === 'R1') {
			return {
				dpi: true,
				pollingRate: true,
				battery: true,
				rgb: false,
				macros: false,
				buttonRemap: false,
				lightMode: false,
				ledSpeed: false,
				sleepTime: true,
				deepSleepTime: true,
				keyResponse: true,
				rippleControl: true,
				angleSnap: true,
			};
		}
		return {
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
	});

	ipcMain.handle('detect-device', async () => {
		try {
			const knownPIDs: Array<{ mode: number; model: DeviceModel }> = [
				{ mode: 0xfa60, model: 'X11' }, // R1, X11SE also use this PID — detected as X11 (same protocol)
				{ mode: 0xfa55, model: 'X11' },
				{ mode: 0xfa61, model: 'R1' },
			];
			for (const { mode, model } of knownPIDs) {
				const device = await usb.findDeviceByIds(0x1d57, mode);
				if (device) {
					return { detected: true, mode, model };
				}
			}
			return { detected: false };
		} catch {
			return { detected: false };
		}
	});

	ipcMain.handle('list-profiles', () => profileManager.listProfiles());
	ipcMain.handle('save-profile', (_, name: string, data: unknown) => profileManager.saveProfile(name, data));
	ipcMain.handle('load-profile', (_, name: string) => profileManager.loadProfile(name));
	ipcMain.handle('delete-profile', (_, name: string) => profileManager.deleteProfile(name));

	ipcMain.handle('get-settings', () => settingsManager.getSettings());
	ipcMain.handle('save-settings', (_, settings) => settingsManager.saveSettings(settings));

	createWindow();

	app.on('activate', function () {
		if (BrowserWindow.getAllWindows().length === 0) createWindow();
	});

	// Ensure driver is closed when app quits
	let isQuitting = false;
	app.on('before-quit', async (e) => {
		if (driver && !isQuitting) {
			e.preventDefault();
			isQuitting = true;
			const driverToClose = driver;
			driver = null;
			try {
				await driverToClose.close();
			} catch (err) {
				console.error('Error during driver cleanup:', err);
			}
			app.quit();
		}
	});
});

app.on('window-all-closed', () => {
	if (process.platform !== 'darwin') {
		app.quit();
	}
});
