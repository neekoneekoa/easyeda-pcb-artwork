function openPanel(path: string, width: number, height: number, id: string): void {
	void (async () => {
		try {
			// Older clients do not expose getViewportSize. Keep the dialog usable there.
			let availableWidth = 1000;
			let availableHeight = 640;
			if (typeof eda.sys_Window.getViewportSize === 'function') {
				try {
					const viewport = eda.sys_Window.getViewportSize();
					if (Number.isFinite(viewport?.width) && viewport.width > 48) availableWidth = viewport.width - 48;
					if (Number.isFinite(viewport?.height) && viewport.height > 96) availableHeight = viewport.height - 96;
				}
				catch { /* Use conservative dimensions when viewport detection fails. */ }
			}
			const opened = await eda.sys_IFrame.openIFrame(path, Math.min(width, availableWidth), Math.min(height, availableHeight), id, {
				grayscaleMask: false,
				minimizeButton: true,
				maximizeButton: true,
			});
			if (!opened) throw new Error('客户端未能打开插件窗口。');
		}
		catch (error) {
			eda.sys_Message.showToastMessage('插件窗口打开失败：' + (error instanceof Error ? error.message : String(error)));
		}
	})();
}
export function activate(): void {}

export function openAbout(): void {
	openPanel('/iframe/about.html', 640, 680, 'pcb-artwork-about');
}

export function openArtwork(): void {
	openPanel('/iframe/editor.html', 1180, 820, 'pcb-artwork-editor');
}

export function openLegacyArtwork(): void {
	openPanel('/iframe/index.html', 580, 650, 'pcb-artwork-preview');
}

export function openSilkscreen(): void {
	openPanel('/iframe/silkscreen.html', 760, 900, 'pcb-silkscreen-manager');
}

export function showPadAdjustmentComingSoon(): void {
	eda.sys_Message.showToastMessage('焊盘调整，敬请期待。');
}

export function openUniqueIdAudit(): void {
	openPanel('/iframe/unique-id-audit.html', 720, 540, 'pcb-unique-id-audit');
}

export function openSchematicStandardizer(): void {
	openPanel('/iframe/schematic-standardizer.html', 800, 620, 'schematic-standardizer');
}
