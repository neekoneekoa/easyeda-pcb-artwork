export function activate(): void {}

export function openArtwork(): void {
	eda.sys_IFrame.openIFrame('/iframe/editor.html', 1180, 820, 'pcb-artwork-editor');
}

export function openLegacyArtwork(): void {
	eda.sys_IFrame.openIFrame('/iframe/index.html', 580, 650, 'pcb-artwork-preview');
}

export function openSilkscreen(): void {
	eda.sys_IFrame.openIFrame('/iframe/silkscreen.html', 760, 900, 'pcb-silkscreen-manager');
}
