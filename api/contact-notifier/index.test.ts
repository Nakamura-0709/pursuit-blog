import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { SESClient } from "@aws-sdk/client-ses";
import { SSMClient } from "@aws-sdk/client-ssm";
import { handler } from "./index.ts";

const ADMIN = "admin@example.com";
const VISITOR = "visitor@example.net";
let failTo: string[] = [];
let discordOk = true;

mock.method(console, "log", () => {});
mock.method(console, "error", () => {});
const VALUES: Record<string, object> = {
	email: { fromEmail: "noreply@example.com", toEmail: ADMIN },
	discord: { contactWebhookUrl: "https://discord.invalid/webhook" },
};
mock.method(SSMClient.prototype, "send", async (cmd: any) => {
	// WithDecryptionを付け忘れると、暗号化されたままの値が返るため
	assert.equal(cmd.input.WithDecryption, true);
	return { Parameter: { Value: JSON.stringify(VALUES[cmd.input.Name]) } };
});
const ses = mock.method(SESClient.prototype, "send", async (cmd: any) => {
	if (failTo.includes(cmd.input.Destination.ToAddresses[0])) {
		throw new Error("SES");
	}
	return {};
});
const discord = mock.method(globalThis, "fetch", async () => ({
	ok: discordOk,
	status: discordOk ? 204 : 500,
	statusText: "",
}) as any);

beforeEach(() => {
	process.env.EMAIL_PARAMETER_NAME = "email";
	process.env.DISCORD_PARAMETER_NAME = "discord";
	failTo = [];
	discordOk = true;
	ses.mock.resetCalls();
	discord.mock.resetCalls();
});

const record = (
	id: string,
	eventName = "INSERT",
	message = "<script>本文</script>\n2行目",
) => ({
	eventID: id,
	eventName,
	dynamodb: {
		NewImage: {
			id: { S: id },
			name: { S: "<b>名前</b>" },
			email: { S: VISITOR },
			subject: { S: "件名&" },
			message: { S: message },
			createdAt: { S: "2026-12-29T00:00:00.000Z" },
			updatedAt: { S: "2026-12-29T00:00:00.000Z" },
		},
	},
});
const run = (...records: unknown[]) =>
	handler({ Records: records } as never, {} as never, () => {});
const mailTo = (to: string) =>
	ses.mock.calls
		.map((c) => (c.arguments[0] as any).input)
		.filter((i) => i.Destination.ToAddresses[0] === to);

test("全部送れたら成功する。管理者あてのHTMLでは入力をエスケープする", async () => {
	await run(record("1"));
	assert.equal(discord.mock.callCount(), 1);
	const html = mailTo(ADMIN)[0].Message.Body.Html.Data;
	assert.ok(html.includes("&lt;script&gt;本文&lt;/script&gt;<br>2行目"));
	assert.ok(html.includes("&lt;b&gt;名前&lt;/b&gt;") && html.includes("件名&amp;"));
	assert.ok(!html.includes("<script>"));
});

test("自動返信に、入力された名前・件名・本文を載せない", async () => {
	await run(record("1"));
	const mail = JSON.stringify(mailTo(VISITOR)[0].Message);
	for (const word of ["<b>名前", "件名&", "本文", "2行目"]) {
		assert.ok(!mail.includes(word), word);
	}
});

test("管理者へのメールかDiscordが失敗したら、残りも処理してからエラーにする", async () => {
	failTo = [ADMIN];
	await assert.rejects(run(record("1"), record("2")), /1: 管理者へのメール, 2: 管理者へのメール/);
	assert.equal(discord.mock.callCount(), 2);

	failTo = [];
	discordOk = false;
	await assert.rejects(run(record("3")), /3: Discord/);
});

test("エラーの文に、個人情報を載せない", async () => {
	failTo = [ADMIN];
	await assert.rejects(run(record("1")), (e: Error) => !e.message.includes(VISITOR) && !e.message.includes("名前"));
});

test("自動返信だけの失敗では、エラーにしない", async () => {
	failTo = [VISITOR];
	await run(record("1"));
});

const sentToDiscord = () =>
	JSON.parse((discord.mock.calls[0].arguments as any)[1].body);

test("Discordには、どの項目か分かる見出しを付けて送る", async () => {
	await run(record("1", "INSERT", "本文 @everyone"));
	const { embeds, allowed_mentions } = sentToDiscord();
	assert.equal(embeds[0].title, "📩 件名: 件名&");
	assert.equal(embeds[0].description, "**本文**\n本文 @everyone");
	assert.deepEqual(embeds[0].fields, [
		{ name: "名前", value: "<b>名前</b>", inline: true },
		{ name: "メールアドレス", value: VISITOR, inline: true },
	]);
	assert.deepEqual(allowed_mentions, { parse: [] });
});

test("長い本文は、絵文字の途中で切らずにDiscordへ送る", async () => {
	await run(record("1", "INSERT", `${"a".repeat(3999)}😀b`));
	assert.equal(sentToDiscord().embeds[0].description, `**本文**\n${"a".repeat(3999)}...`);
});

test("期限切れの削除では、何も送らない", async () => {
	await run(record("1", "REMOVE"));
	assert.equal(ses.mock.callCount() + discord.mock.callCount(), 0);
});

test("読めないレコードがあっても、残りを処理してからエラーにする", async () => {
	const broken = { eventID: "x", eventName: "INSERT", dynamodb: { NewImage: {} } };
	await assert.rejects(run(broken, record("2")), /x: レコードの処理/);
	assert.equal(discord.mock.callCount(), 1);
});
