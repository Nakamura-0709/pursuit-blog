import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { handler } from "./index.ts";

const send = mock.method(DynamoDBDocumentClient.prototype, "send", async () => ({}));
const valid = {
	name: "山田",
	email: "taro@example.com",
	subject: "相談",
	message: "1行目\n2行目",
};

beforeEach(() => {
	process.env.CONTACTS_TABLE_NAME = "contacts";
	send.mock.resetCalls();
});

async function call(
	body: unknown,
	headers: Record<string, string> = { "X-From-CloudFront": "true" },
) {
	const event = {
		httpMethod: "POST",
		headers,
		body: typeof body === "string" ? body : JSON.stringify(body),
	};
	const res = await handler(event as never);
	return { status: res.statusCode, body: JSON.parse(res.body) };
}

test("90日後の期限を秒で付けて保存する", async () => {
	const before = Math.floor(Date.now() / 1000);
	const res = await call(valid);
	assert.equal(res.status, 201);
	assert.equal(res.body.success, true);

	const { Item } = (send.mock.calls[0].arguments[0] as any).input;
	assert.equal(Item.message, valid.message);
	const days90 = 90 * 24 * 60 * 60;
	assert.ok(Number.isInteger(Item.expires_at));
	assert.ok(Item.expires_at >= before + days90);
	assert.ok(Item.expires_at <= Math.floor(Date.now() / 1000) + days90);
});

test("CloudFrontの目印がなければ403。名前の大文字小文字は問わない", async () => {
	assert.equal((await call(valid, {})).status, 403);
	assert.equal((await call(valid, { "X-From-CloudFront": "no" })).status, 403);
	assert.equal(send.mock.callCount(), 0);
	assert.equal((await call(valid, { "x-from-cloudfront": "true" })).status, 201);
});

test("正しくない入力は保存せず、画面に出す文と一緒に400を返す", async () => {
	const bad: unknown[] = [
		"{",
		"null",
		"[]",
		{ ...valid, name: "  " },
		{ ...valid, name: 1 },
		{ ...valid, message: { a: 1 } },
		{ ...valid, name: "あ".repeat(101) },
		{ ...valid, subject: "あ".repeat(201) },
		{ ...valid, message: "あ".repeat(5001) },
		{ ...valid, subject: "a\r\nBcc: x@example.com" },
		{ ...valid, email: "taro" },
		{ ...valid, email: "a@example.com,b@example.com" },
		{ ...valid, email: "a@example.com b@example.com" },
	];
	for (const body of bad) {
		const res = await call(body);
		assert.equal(res.status, 400, JSON.stringify(body).slice(0, 60));
		assert.ok(res.body.message);
	}
	assert.equal(send.mock.callCount(), 0);
});

test("件名は省略でき、上限ちょうどの長さは通る", async () => {
	const { subject, ...rest } = valid;
	assert.equal((await call(rest)).status, 201);
	assert.equal((await call({ ...valid, name: "あ".repeat(100) })).status, 201);
	assert.equal((await call({ ...valid, email: "a.b+c@sub.example.co.jp" })).status, 201);
});

test("保存に失敗したら500を返す", async (t) => {
	t.mock.method(console, "error", () => {});
	send.mock.mockImplementationOnce(async () => {
		throw new Error("DynamoDB");
	});
	assert.equal((await call(valid)).status, 500);
});
