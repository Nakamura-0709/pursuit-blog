import type { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";

const dynamoClient = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(dynamoClient);

const RETENTION_SECONDS = 90 * 24 * 60 * 60;

interface ContactRequest {
	name: string;
	email: string;
	subject: string;
	message: string;
}

// 名前と件名は通知のDiscord（1項目1024字まで）に切らずに載せるため、それより短くする
const FIELDS = {
	name: { label: "お名前", max: 100, required: true, multiline: false },
	email: { label: "メールアドレス", max: 254, required: true, multiline: false },
	subject: { label: "件名", max: 200, required: false, multiline: false },
	message: { label: "メッセージ", max: 5000, required: true, multiline: true },
} as const;

// 厳密なRFC準拠にしない理由: 実在するかは送ってみないと分からない。
// 宛先を複数にできる区切り文字と、明らかな書き間違いだけを弾く
const EMAIL_PATTERN = /^[^\s@,;:<>()[\]\\"]+@[^\s@,;:<>()[\]\\"]+\.[^\s@,;:<>()[\]\\".]+$/;

function parseContact(body: string): ContactRequest | { error: string } {
	let input: unknown;
	try {
		input = JSON.parse(body);
	} catch {
		return { error: "リクエストの形式が正しくありません" };
	}
	if (typeof input !== "object" || input === null || Array.isArray(input)) {
		return { error: "リクエストの形式が正しくありません" };
	}

	const contact: ContactRequest = {
		name: "",
		email: "",
		subject: "",
		message: "",
	};
	for (const key of Object.keys(FIELDS) as (keyof typeof FIELDS)[]) {
		const { label, max, required, multiline } = FIELDS[key];
		const raw = (input as Record<string, unknown>)[key] ?? "";
		if (typeof raw !== "string") {
			return { error: `${label}の形式が正しくありません` };
		}
		const value = raw.trim();
		if (required && !value) {
			return { error: `${label}を入力してください` };
		}
		if (value.length > max) {
			return { error: `${label}は${max}文字以内で入力してください` };
		}
		if (!multiline && /\p{Cc}/u.test(value)) {
			return { error: `${label}に使えない文字が含まれています` };
		}
		contact[key] = value;
	}

	if (!EMAIL_PATTERN.test(contact.email)) {
		return { error: "メールアドレスの形式が正しくありません" };
	}
	return contact;
}

// API GatewayのURLを直接呼ぶアクセスを減らすための目印。値は推測できるため、認証の代わりにはならない
function isFromCloudFront(event: APIGatewayProxyEvent): boolean {
	return Object.entries(event.headers ?? {}).some(
		([name, value]) =>
			name.toLowerCase() === "x-from-cloudfront" && value === "true",
	);
}

export const handler = async (
	event: APIGatewayProxyEvent,
): Promise<APIGatewayProxyResult> => {
	try {
		// CORSヘッダー
		const headers = {
			"Content-Type": "application/json",
			"Access-Control-Allow-Origin": "*",
			"Access-Control-Allow-Headers":
				"Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token",
			"Access-Control-Allow-Methods": "POST,OPTIONS",
		};

		if (!isFromCloudFront(event)) {
			return {
				statusCode: 403,
				headers,
				body: JSON.stringify({ success: false, error: "Forbidden" }),
			};
		}

		// OPTIONSリクエスト（CORS preflight）の処理
		if (event.httpMethod === "OPTIONS") {
			return {
				statusCode: 200,
				headers,
				body: "",
			};
		}

		// POSTリクエストの処理
		if (event.httpMethod !== "POST") {
			return {
				statusCode: 405,
				headers,
				body: JSON.stringify({ error: "Method not allowed" }),
			};
		}

		// リクエストボディの解析
		if (!event.body) {
			return {
				statusCode: 400,
				headers,
				body: JSON.stringify({ error: "Request body is required" }),
			};
		}

		const contactData = parseContact(event.body);

		if ("error" in contactData) {
			return {
				statusCode: 400,
				headers,
				// messageも返す理由: フォームはresult.messageを画面に出すため
				body: JSON.stringify({
					success: false,
					error: contactData.error,
					message: contactData.error,
				}),
			};
		}

		// DynamoDBに保存
		const tableName = process.env.CONTACTS_TABLE_NAME;

		if (!tableName) {
			return {
				statusCode: 500,
				headers,
				body: JSON.stringify({
					error: "CONTACTS_TABLE_NAME environment variable is required",
				}),
			};
		}

		const now = new Date();
		const timestamp = now.toISOString();

		const item = {
			id: `${timestamp}-${Math.random().toString(36).substr(2, 9)}`,
			name: contactData.name,
			email: contactData.email,
			subject: contactData.subject,
			message: contactData.message,
			createdAt: timestamp,
			updatedAt: timestamp,
			expires_at: Math.floor(now.getTime() / 1000) + RETENTION_SECONDS,
		};

		await docClient.send(
			new PutCommand({
				TableName: tableName,
				Item: item,
			}),
		);

		// 高速レスポンス（通知処理はLambda 2で非同期実行）
		return {
			statusCode: 201,
			headers,
			body: JSON.stringify({
				success: true,
				message: "Contact created successfully",
				id: item.id,
			}),
		};
	} catch (error) {
		console.error("Error creating contact:", error);

		return {
			statusCode: 500,
			headers: {
				"Content-Type": "application/json",
				"Access-Control-Allow-Origin": "*",
			},
			body: JSON.stringify({
				success: false,
				error: "Internal server error",
			}),
		};
	}
};
