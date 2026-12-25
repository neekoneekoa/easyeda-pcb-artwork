import path from 'node:path';
import { build } from 'esbuild';
import fs from 'fs-extra';
import ignore from 'ignore';
import JSZip from 'jszip';

/**
 * 将多行字符串拆分成字符串数组
 */
export function multiLineStrToArray(str: string): Array<string> {
	return str.split(/[\r\n]+/);
}

/**
 * 检查 UUID 是否合法
 */
export function testUuid(uuid?: string): uuid is string {
	const regExp = /^[a-z0-9]{32}$/;
	if (uuid && uuid !== '00000000000000000000000000000000') {
		return regExp.test(uuid.trim());
	}
	else {
		return false;
	}
}

/**
 * 获取正确的 UUID
 */
export function fixUuid(uuid?: string): string {
	uuid = uuid?.trim() || undefined;
	if (testUuid(uuid)) {
		return uuid.trim();
	}
	else {
		return crypto.randomUUID().replaceAll('-', '');
	}
}

/**
 * 获取要打包的文件列表
 */
export function getPackageFileList(rootDir: string): Array<string> {
	const filepathListWithoutFilter = fs.readdirSync(rootDir, { encoding: 'utf-8', recursive: true });
	const edaignoreListWithoutResolve = multiLineStrToArray(fs.readFileSync(path.join(rootDir, '.edaignore'), { encoding: 'utf-8' }));
	const edaignoreList: Array<string> = [];
	for (const edaignoreLine of edaignoreListWithoutResolve) {
		if (edaignoreLine.endsWith('/') || edaignoreLine.endsWith('\\')) {
			edaignoreList.push(edaignoreLine.slice(0, edaignoreLine.length - 1));
		}
		else {
			edaignoreList.push(edaignoreLine);
		}
	}
	const edaignore = ignore().add(edaignoreList);
	const filepathListWithoutResolve = edaignore.filter(filepathListWithoutFilter);
	const fileList: Array<string> = [];
	for (const filepath of filepathListWithoutResolve) {
		if (fs.lstatSync(path.join(rootDir, filepath)).isFile()) {
			fileList.push(filepath.replace(/\\/g, '/'));
		}
	}
	return fileList;
}

/**
 * 打包扩展为 eext 文件
 */
export async function packageExtension(rootDir: string, outputPath: string): Promise<void> {
	const fileList = getPackageFileList(rootDir);
	const silkPanel = 'iframe/silkscreen.js';
	const silkPage = 'iframe/silkscreen.html';
	// Keep the panel self-contained in the editor's iframe.
	const panel = await build({
		entryPoints: [path.join(rootDir, silkPanel)],
		bundle: true,
		format: 'iife',
		platform: 'browser',
		write: false,
	});

	const zip = new JSZip();
	for (const file of fileList) {
		const filePath = path.join(rootDir, file);
		if (file === silkPanel) {
			continue;
		}
		if (file === silkPage) {
			const html = await fs.readFile(filePath, 'utf8');
			const tag = '<script type="module" src="./silkscreen.js"></script>';
			if (!html.includes(tag) || !html.includes('</body>')) {
				throw new Error('Silkscreen panel script placeholder is missing.');
			}
			const script = panel.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
			zip.file(file, html.replace(tag, '').replace('</body>', () => `<script>
try {
${script}
} catch (error) {
	const message = '丝印面板启动失败：' + (error?.message || String(error));
	document.getElementById('status').textContent = message;
	document.getElementById('summary').textContent = message;
}
</script></body>`));
		}
		else {
			zip.file(file, fs.createReadStream(filePath));
		}
	}

	const nodeStream = zip.generateNodeStream({ type: 'nodebuffer', streamFiles: true, compression: 'DEFLATE', compressionOptions: { level: 9 } });
	const writeStream = fs.createWriteStream(outputPath);

	return new Promise((resolve, reject) => {
		nodeStream.pipe(writeStream);
		writeStream.on('finish', resolve);
		writeStream.on('error', reject);
		nodeStream.on('error', reject);
	});
}
