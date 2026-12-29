import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATEGORIES = ["portfolio", "life"];

export function findImageRefs(markdown) {
	const { data, content } = matter(markdown);
	const refs = data.thumbnail ? [String(data.thumbnail)] : [];

	const body = content
		.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[^\n]*$/gm, "")
		.replace(/`[^`\n]*`/g, "");
	for (const m of body.matchAll(/!\[[^\]]*\]\(\s*<?([^)\s>]+)/g)) {
		refs.push(m[1]);
	}
	for (const m of body.matchAll(/<img\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi)) {
		refs.push(m[1]);
	}
	return [...new Set(refs)].filter(
		(ref) => !/^(https?:)?\/\/|^data:/i.test(ref),
	);
}

// fs.existsSyncを使わない理由: WindowsとmacOSは大文字と小文字を区別せず、
// 手元では通るのに本番(S3)で404になる違いを見落とすため
export function listFiles(dir) {
	return new Set(
		fs
			.readdirSync(dir, { recursive: true, withFileTypes: true })
			.filter((entry) => entry.isFile())
			.map((entry) =>
				path
					.relative(dir, path.join(entry.parentPath, entry.name))
					.split(path.sep)
					.join("/"),
			),
	);
}

export function findMissingImages(root) {
	const files = listFiles(path.join(root, "public"));
	const missing = [];
	let articles = 0;

	for (const category of CATEGORIES) {
		const dir = path.join(root, "content", category);
		for (const name of fs.readdirSync(dir)) {
			if (!name.endsWith(".md") || name.startsWith("template_")) continue;
			articles++;
			const markdown = fs.readFileSync(path.join(dir, name), "utf8");
			for (const ref of findImageRefs(markdown)) {
				const file = decodeURI(ref.replace(/[?#].*$/, ""));
				if (!file.startsWith("/") || !files.has(file.slice(1))) {
					missing.push({ article: `content/${category}/${name}`, ref });
				}
			}
		}
	}
	return { articles, missing };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const { articles, missing } = findMissingImages(ROOT);
	if (articles === 0) {
		console.error("記事が1つも見つかりません");
		process.exit(1);
	}
	if (missing.length > 0) {
		console.error(`ファイルのない画像が${missing.length}件あります`);
		for (const { article, ref } of missing)
			console.error(`  ${article}: ${ref}`);
		process.exit(1);
	}
	console.log(`${articles}記事の画像を確認しました`);
}
