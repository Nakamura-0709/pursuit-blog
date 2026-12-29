import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
	checkArticles,
	findArticleLinks,
	findImageRefs,
} from "./check-articles.mjs";

function makeSite(t, articles, images) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "article-images-"));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	for (const dir of ["content/portfolio", "content/life", "public/images"]) {
		fs.mkdirSync(path.join(root, dir), { recursive: true });
	}
	for (const [name, body] of Object.entries(articles)) {
		fs.writeFileSync(path.join(root, "content", name), body);
	}
	for (const name of images) {
		fs.writeFileSync(path.join(root, "public/images", name), "");
	}
	return root;
}

test("サムネイル・本文・imgタグの画像を集める", () => {
	const refs = findImageRefs(
		'---\nthumbnail: "/images/t.webp"\n---\n![a](/images/a.png "題")\n<img alt="b" src="/images/b.png" />\n',
	);
	assert.deepEqual(refs, ["/images/t.webp", "/images/a.png", "/images/b.png"]);
});

test("コードの中と、外部の画像は対象にしない", () => {
	const refs = findImageRefs(
		"```md\n![a](/images/a.png)\n```\n`![b](/images/b.png)`\n![c](https://example.com/c.png)\n![d](/images/d.png)\n",
	);
	assert.deepEqual(refs, ["/images/d.png"]);
});

test("ファイルのない画像だけを、記事の名前と一緒に返す", (t) => {
	const root = makeSite(
		t,
		{
			"portfolio/1.md":
				"---\nthumbnail: /images/none.webp\n---\n![a](/images/a.png)",
			"life/2.md": "![a](/images/a.webp)",
			"life/template_x.md": "![a](/images/template.png)",
		},
		["a.png"],
	);
	assert.deepEqual(checkArticles(root), {
		articles: 2,
		missing: [
			{ article: "portfolio/1.md", kind: "画像", ref: "/images/none.webp" },
			{ article: "life/2.md", kind: "画像", ref: "/images/a.webp" },
		],
	});
});

test("大文字と小文字の違いも、ないものとして扱う", (t) => {
	const root = makeSite(t, { "life/1.md": "![a](/images/A.png)" }, ["a.png"]);
	assert.equal(checkArticles(root).missing.length, 1);
});

test("記事へのリンクを集め、コードの中と外部のリンクは除く", () => {
	const links = findArticleLinks(
		"[a](/portfolio/1#x) **[b](/life/2)** `[c](/life/3)` [d](https://example.com/life/4) [e](/about)",
	);
	assert.deepEqual(links, ["/portfolio/1", "/life/2"]);
});

test("ない記事へのリンクを返す", (t) => {
	const root = makeSite(
		t,
		{ "portfolio/1.md": "[a](/life/2) [b](/life/3)", "life/2.md": "" },
		[],
	);
	assert.deepEqual(checkArticles(root).missing, [
		{ article: "portfolio/1.md", kind: "記事", ref: "/life/3" },
	]);
});
