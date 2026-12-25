export function activate(): void {}

export function openAbout(): void {
	eda.sys_IFrame.openIFrame('/iframe/about.html', 640, 680, 'pcb-artwork-about');
}

export function openArtwork(): void {
	eda.sys_IFrame.openIFrame('/iframe/editor.html', 1180, 820, 'pcb-artwork-editor');
}

export function openLegacyArtwork(): void {
	eda.sys_IFrame.openIFrame('/iframe/index.html', 580, 650, 'pcb-artwork-preview');
}

export function openSilkscreen(): void {
	eda.sys_IFrame.openIFrame('/iframe/silkscreen.html', 760, 900, 'pcb-silkscreen-manager');
}

export function showPadAdjustmentComingSoon(): void {
	eda.sys_Message.showToastMessage('焊盘调整，敬请期待。');
}

export function openUniqueIdAudit(): void {
	eda.sys_IFrame.openIFrame('/iframe/unique-id-audit.html', 720, 540, 'pcb-unique-id-audit');
}

export function openSchematicStandardizer(): void {
	eda.sys_IFrame.openIFrame('/iframe/schematic-standardizer.html', 800, 620, 'schematic-standardizer', { grayscaleMask: false, minimizeButton: true });
}
