import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATEGORIES = ["portfolio", "life"];

function removeCode(content) {
	return content
		.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[^\n]*$/gm, "")
		.replace(/`[^`\n]*`/g, "");
}

export function findArticleLinks(markdown) {
	const body = removeCode(matter(markdown).content);
	const links = body.matchAll(
		/\]\(\s*<?(\/(?:portfolio|life)\/[^)\s>?#]+)|<a\b[^>]*?\shref\s*=\s*["'](\/(?:portfolio|life)\/[^"'?#]+)/gi,
	);
	return [...new Set([...links].map((m) => (m[1] ?? m[2]).replace(/\/$/, "")))];
}

export function findImageRefs(markdown) {
	const { data, content } = matter(markdown);
	const refs = data.thumbnail ? [String(data.thumbnail)] : [];

	const body = removeCode(content);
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

export function checkArticles(root) {
	const files = listFiles(path.join(root, "public"));
	const articles = CATEGORIES.flatMap((category) =>
		fs
			.readdirSync(path.join(root, "content", category))
			.filter((name) => name.endsWith(".md") && !name.startsWith("template_"))
			.map((name) => `${category}/${name}`),
	);
	const urls = new Set(articles.map((a) => `/${a.replace(/\.md$/, "")}`));
	const missing = [];

	for (const article of articles) {
		const file = path.join(root, "content", article);
		const markdown = fs.readFileSync(file, "utf8");
		for (const ref of findImageRefs(markdown)) {
			const image = decodeURI(ref.replace(/[?#].*$/, ""));
			if (!image.startsWith("/") || !files.has(image.slice(1))) {
				missing.push({ article, kind: "画像", ref });
			}
		}
		for (const ref of findArticleLinks(markdown)) {
			if (!urls.has(ref)) missing.push({ article, kind: "記事", ref });
		}
	}
	return { articles: articles.length, missing };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const { articles, missing } = checkArticles(ROOT);
	if (articles === 0) {
		console.error("記事が1つも見つかりません");
		process.exit(1);
	}
	if (missing.length > 0) {
		console.error(`リンク先のない画像や記事が${missing.length}件あります`);
		for (const { article, kind, ref } of missing) {
			console.error(`  content/${article}: ${kind} ${ref}`);
		}
		process.exit(1);
	}
	console.log(`${articles}記事の画像とリンクを確認しました`);
}
