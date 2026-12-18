import { createHash, randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import type { Express } from "express";
import { inArray, sql } from "drizzle-orm";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth/crypto.js";
import { LoginLimiter } from "../src/auth/rateLimit.js";
import type { Config } from "../src/config.js";
import { createDb } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrations.js";
import { campaignMembers, campaigns, users } from "../src/db/schema.js";
import { ensurePlayer } from "../src/campaign/access.js";
import * as svc from "../src/campaign/service.js";

export const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://dnd:dnd@localhost:5430/dnd";
export const config: Config = {
	DATABASE_URL,
	PORT: 0,
	PUBLIC_URL: "http://localhost:3000",
	SESSION_SECRET: "test-secret-test-secret-test-secret-123",
	TRUST_PROXY: 0,
	MIGRATE_ON_START: true,
};
export const REDIRECT = "http://localhost:9999/callback";

export const { pool, db } = createDb(DATABASE_URL);

export async function setup() {
	await runMigrations(db);
}

export async function makeUser(overrides: Partial<typeof users.$inferInsert> = {}) {
	const email = `${randomUUID()}@example.test`;
	const password = "correct horse battery staple";
	const [user] = await db
		.insert(users)
		.values({ email, displayName: "Tester", passwordHash: await hashPassword(password), ...overrides })
		.returning();
	return { user: user!, email, password };
}

export async function cleanup(userIds: string[]) {
	for (const id of userIds) await db.delete(users).where(sql`id = ${id}`);
}

export const makeApp = (limiter = new LoginLimiter()): Express => createApp(config, db, { limiter });

export function pkce() {
	const verifier = randomBytes(32).toString("base64url");
	return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

export async function registerClient(app: Express) {
	const res = await request(app)
		.post("/register")
		.send({
			redirect_uris: [REDIRECT],
			token_endpoint_auth_method: "none",
			grant_types: ["authorization_code", "refresh_token"],
			response_types: ["code"],
			client_name: "Test Client",
		});
	return res.body.client_id as string;
}

/** Hit /authorize and pull the signed `pending` value out of the login form. */
export async function startAuthorize(app: Express, clientId: string, challenge: string, state = "st4te") {
	const res = await request(app).get("/authorize").query({
		response_type: "code",
		client_id: clientId,
		redirect_uri: REDIRECT,
		code_challenge: challenge,
		code_challenge_method: "S256",
		state,
	});
	const pending = /name="pending" value="([^"]+)"/.exec(res.text)?.[1];
	return { res, pending: pending! };
}

export const form = (data: Record<string, string>) => new URLSearchParams(data).toString();

/** Run the whole OAuth flow for a user and return the tokens. */
export async function signIn(app: Express, email: string, password: string) {
	const clientId = await registerClient(app);
	const { verifier, challenge } = pkce();
	const { pending } = await startAuthorize(app, clientId, challenge);
	const login = await request(app).post("/login").type("form").send(form({ pending, email, password }));
	const loc = new URL(login.headers.location!);
	const code = loc.searchParams.get("code")!;
	const token = await request(app)
		.post("/token")
		.type("form")
		.send(form({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: clientId, redirect_uri: REDIRECT }));
	return { clientId, login, code, verifier, token };
}

/** Parse the JSON-RPC message out of a streamable HTTP response (SSE or plain JSON). */
export function rpcResult(res: request.Response) {
	const raw = res.headers["content-type"]?.includes("text/event-stream") ? /^data: (.*)$/m.exec(res.text)?.[1] : res.text;
	return JSON.parse(raw ?? "null");
}

export async function mcpCall(app: Express, bearer: string, method: string, params: object = {}) {
	const res = await request(app)
		.post("/mcp")
		.set("Accept", "application/json, text/event-stream")
		.set("Authorization", `Bearer ${bearer}`)
		.send({ jsonrpc: "2.0", id: 1, method, params });
	return { res, rpc: rpcResult(res) };
}

export async function callTool(app: Express, bearer: string, name: string, args: object = {}) {
	const { rpc } = await mcpCall(app, bearer, "tools/call", { name, arguments: args });
	const text: string = rpc.result.content[0].text;
	return { isError: !!rpc.result.isError, text, json: () => JSON.parse(text) };
}

/** A user with a campaign (and optionally a second, non-owner member), plus cleanup for both. */
export function sceneFactory() {
	const userIds: string[] = [];
	const campaignIds: string[] = [];
	return {
		async scene(withMember = false) {
			const { user, email, password } = await makeUser();
			userIds.push(user.id);
			const created = await svc.createCampaign(db, user.id, { name: "Scene" });
			campaignIds.push(created.campaign_id);
			let member: string | undefined;
			if (withMember) {
				const { user: m } = await makeUser();
				userIds.push(m.id);
				const player = await ensurePlayer(db, m.id);
				await db.insert(campaignMembers).values({ campaignId: created.campaign_id, playerId: player.id, role: "player" });
				member = m.id;
			}
			return { owner: user.id, member, campaign: created.campaign_id, email, password };
		},
		async teardown() {
			if (campaignIds.length) await db.delete(campaigns).where(inArray(campaigns.id, campaignIds));
			await cleanup(userIds);
		},
	};
}

/** The example calendar from the calendar guide. Campaign day 11 is the 14th of Reedwane. */
export const CALENDAR = {
	months: [
		{ name: "Reedwane", days: 30, season: "autumn" },
		{ name: "Saltfall", days: 30, season: "autumn" },
		{ name: "Greyfrost", days: 30, season: "winter" },
	],
	weekdays: ["Tideday", "Netday", "Hearthday", "Gullday", "Saltday"],
	era: "of the Tidewives",
	anchor: { day: 11, year: 412, month: "Reedwane", date: 14, weekday: "Hearthday" },
	moon: { name: "Ael", cycle_days: 29, new_moon_day: 15 },
};
