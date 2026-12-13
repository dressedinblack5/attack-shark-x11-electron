import { contextBridge, ipcRenderer } from 'electron';
import type { AppSettings } from '../main/storage/settingsManager.js';
import type { DeviceModel } from '../main/driver/types.js';

interface DeviceInfoData {
	manufacturer: string;
	product: string;
	serialNumber: string;
	vendorId: string;
	productId: string;
	bcdDevice: string;
	connectionMode: string;
	interfaces: number;
}

// Custom APIs for renderer
export const api = {
	detectDevice: (): Promise<{ detected: boolean; mode?: number; model?: string }> =>
		ipcRenderer.invoke('detect-device'),
	connectDevice: (params: number | { model: string; mode: number }): Promise<{ success: boolean; error?: string }> =>
		ipcRenderer.invoke('connect-device', params),
	getBattery: (): Promise<number> => ipcRenderer.invoke('get-battery'),
	setDpi: (config: unknown): Promise<number> => ipcRenderer.invoke('set-dpi', config),
	getDpi: (): Promise<Buffer> => ipcRenderer.invoke('get-dpi'),
	resetDevice: (): Promise<{ success: boolean }> => ipcRenderer.invoke('reset-device'),
	setPollingRate: (rate: number): Promise<number> => ipcRenderer.invoke('set-polling-rate', rate),
	setUserPreferences: (prefs: unknown): Promise<number> => ipcRenderer.invoke('set-user-preferences', prefs),
	setMacro: (config: unknown): Promise<number> => ipcRenderer.invoke('set-macro', config),
	setCustomMacro: (options: unknown): Promise<void> => ipcRenderer.invoke('set-custom-macro', options),
	sendCustomMacro: (packets: unknown): Promise<void> => ipcRenderer.invoke('send-custom-macro', packets),
	listProfiles: (): Promise<string[]> => ipcRenderer.invoke('list-profiles'),
	saveProfile: (name: string, data: unknown): Promise<void> => ipcRenderer.invoke('save-profile', name, data),
	loadProfile: (name: string): Promise<unknown> => ipcRenderer.invoke('load-profile', name),
	deleteProfile: (name: string): Promise<void> => ipcRenderer.invoke('delete-profile', name),
	getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('get-settings'),
	saveSettings: (settings: AppSettings): Promise<void> => ipcRenderer.invoke('save-settings', settings),
	getSummary: (): Promise<unknown> => ipcRenderer.invoke('get-summary'),
	getDeviceInfo: (): Promise<DeviceInfoData> => ipcRenderer.invoke('get-device-info'),
	getDeviceModel: (): Promise<DeviceModel> => ipcRenderer.invoke('get-device-model'),
	getDeviceCapabilities: (): Promise<Record<string, boolean>> => ipcRenderer.invoke('get-device-capabilities'),
	onBatteryUpdated: (callback: (level: number) => void): (() => void) => {
		const handler = (_event: Electron.IpcRendererEvent, value: number): void => callback(value);
		ipcRenderer.on('battery-updated', handler);
		return () => ipcRenderer.removeListener('battery-updated', handler);
	},
	onDeviceConnected: (callback: (device: { mode: number; model: DeviceModel }) => void): (() => void) => {
		const handler = (_event: Electron.IpcRendererEvent, device: { mode: number; model: DeviceModel }): void =>
			callback(device);
		ipcRenderer.on('device-connected', handler);
		return () => ipcRenderer.removeListener('device-connected', handler);
	},
};

if (process.contextIsolated) {
	try {
		contextBridge.exposeInMainWorld('api', api);
	} catch (error) {
		console.error('[preload] contextBridge error:', error);
	}
} else {
	window.api = api;
}
