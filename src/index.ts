export function activate(): void {}

export function openArtwork(): void {
	eda.sys_IFrame.openIFrame('/iframe/index.html', 580, 650, 'pcb-artwork-preview');
}
