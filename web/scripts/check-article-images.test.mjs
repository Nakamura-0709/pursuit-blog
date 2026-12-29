import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { findImageRefs, findMissingImages } from "./check-article-images.mjs";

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
	assert.deepEqual(findMissingImages(root), {
		articles: 2,
		missing: [
			{ article: "content/portfolio/1.md", ref: "/images/none.webp" },
			{ article: "content/life/2.md", ref: "/images/a.webp" },
		],
	});
});

test("大文字と小文字の違いも、ないものとして扱う", (t) => {
	const root = makeSite(t, { "life/1.md": "![a](/images/A.png)" }, ["a.png"]);
	assert.equal(findMissingImages(root).missing.length, 1);
});
