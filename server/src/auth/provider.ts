import type { Response } from "express";
import { and, eq, gt, isNull, or } from "drizzle-orm";
import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import type { AuthorizationParams, OAuthServerProvider } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import {
  InvalidGrantError,
  InvalidTokenError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { OAuthClientInformationFull, OAuthTokenRevocationRequest, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { Db } from "../db/client.js";
import { oauthClients, oauthCodes, oauthTokens, users } from "../db/schema.js";
import { randomToken, sha256, sign } from "./crypto.js";
import { renderLoginPage } from "./loginPage.js";

export const ACCESS_TOKEN_TTL_S = 60 * 60; // 1 hour
export const REFRESH_TOKEN_TTL_S = 30 * 24 * 60 * 60; // 30 days
export const CODE_TTL_S = 5 * 60;
export const PENDING_TTL_S = 10 * 60;

/** What the login form carries between /authorize and /login. Signed, so it cannot be altered. */
export interface PendingAuthorization extends Record<string, unknown> {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state?: string;
  scopes: string[];
  resource?: string;
}

export class DbOAuthProvider implements OAuthServerProvider {
  constructor(
    private readonly db: Db,
    private readonly sessionSecret: string,
  ) {}

  get clientsStore(): OAuthRegisteredClientsStore {
    return {
      getClient: async (clientId) => {
        const [row] = await this.db.select().from(oauthClients).where(eq(oauthClients.clientId, clientId));
        return row ? (row.info as OAuthClientInformationFull) : undefined;
      },
      registerClient: async (client) => {
        const full = client as OAuthClientInformationFull;
        await this.db.insert(oauthClients).values({ clientId: full.client_id, info: full });
        return full;
      },
    };
  }

  /** Show the login page. The user's credentials are handled by POST /login (see routes.ts). */
  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
    const pending: PendingAuthorization = {
      clientId: client.client_id,
      redirectUri: params.redirectUri,
      codeChallenge: params.codeChallenge,
      state: params.state,
      scopes: params.scopes ?? [],
      resource: params.resource?.href,
    };
    res
      .status(200)
      .type("html")
      .send(renderLoginPage({ pending: sign(pending, this.sessionSecret, PENDING_TTL_S), clientName: client.client_name }));
  }

  /** Called by /login after the password check. Returns the authorization code. */
  async issueCode(userId: string, pending: PendingAuthorization): Promise<string> {
    const code = randomToken();
    await this.db.insert(oauthCodes).values({
      codeHash: sha256(code),
      clientId: pending.clientId,
      userId,
      redirectUri: pending.redirectUri,
      codeChallenge: pending.codeChallenge,
      scopes: pending.scopes,
      resource: pending.resource ?? null,
      expiresAt: new Date(Date.now() + CODE_TTL_S * 1000),
    });
    return code;
  }

  async challengeForAuthorizationCode(client: OAuthClientInformationFull, authorizationCode: string): Promise<string> {
    const [row] = await this.db
      .select()
      .from(oauthCodes)
      .where(and(eq(oauthCodes.codeHash, sha256(authorizationCode)), eq(oauthCodes.clientId, client.client_id)));
    if (!row) throw new InvalidGrantError("Invalid authorization code");
    return row.codeChallenge;
  }

  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull,
    authorizationCode: string,
    _codeVerifier?: string,
    redirectUri?: string,
  ): Promise<OAuthTokens> {
    // Consume atomically so a code can only be exchanged once.
    const [row] = await this.db
      .update(oauthCodes)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(oauthCodes.codeHash, sha256(authorizationCode)),
          eq(oauthCodes.clientId, client.client_id),
          isNull(oauthCodes.usedAt),
          gt(oauthCodes.expiresAt, new Date()),
        ),
      )
      .returning();
    if (!row) throw new InvalidGrantError("Invalid, expired or already used authorization code");
    if (redirectUri && redirectUri !== row.redirectUri) throw new InvalidGrantError("redirect_uri mismatch");
    return this.issueTokens(row.userId, client.client_id, row.scopes, row.resource);
  }

  async exchangeRefreshToken(client: OAuthClientInformationFull, refreshToken: string): Promise<OAuthTokens> {
    // Rotate: revoking the old row and issuing a new pair; a replayed refresh token finds nothing.
    const [row] = await this.db
      .update(oauthTokens)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(oauthTokens.refreshTokenHash, sha256(refreshToken)),
          eq(oauthTokens.clientId, client.client_id),
          isNull(oauthTokens.revokedAt),
          gt(oauthTokens.refreshExpiresAt, new Date()),
        ),
      )
      .returning();
    if (!row) throw new InvalidGrantError("Invalid or expired refresh token");
    const [user] = await this.db.select({ disabledAt: users.disabledAt }).from(users).where(eq(users.id, row.userId));
    if (!user || user.disabledAt) throw new InvalidGrantError("User is disabled");
    return this.issueTokens(row.userId, client.client_id, row.scopes, row.resource);
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const [row] = await this.db
      .select({ t: oauthTokens, disabledAt: users.disabledAt })
      .from(oauthTokens)
      .innerJoin(users, eq(users.id, oauthTokens.userId))
      .where(and(eq(oauthTokens.accessTokenHash, sha256(token)), isNull(oauthTokens.revokedAt)));
    if (!row || row.disabledAt || row.t.accessExpiresAt.getTime() < Date.now()) {
      throw new InvalidTokenError("Invalid or expired access token");
    }
    return {
      token,
      clientId: row.t.clientId,
      scopes: row.t.scopes,
      expiresAt: Math.floor(row.t.accessExpiresAt.getTime() / 1000),
      ...(row.t.resource ? { resource: new URL(row.t.resource) } : {}),
      extra: { userId: row.t.userId },
    };
  }

  async revokeToken(client: OAuthClientInformationFull, request: OAuthTokenRevocationRequest): Promise<void> {
    const h = sha256(request.token);
    await this.db
      .update(oauthTokens)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(oauthTokens.clientId, client.client_id),
          or(eq(oauthTokens.accessTokenHash, h), eq(oauthTokens.refreshTokenHash, h)),
        ),
      );
  }

  private async issueTokens(userId: string, clientId: string, scopes: string[], resource: string | null): Promise<OAuthTokens> {
    const access = randomToken();
    const refresh = randomToken();
    const now = Date.now();
    await this.db.insert(oauthTokens).values({
      accessTokenHash: sha256(access),
      refreshTokenHash: sha256(refresh),
      clientId,
      userId,
      scopes,
      resource,
      accessExpiresAt: new Date(now + ACCESS_TOKEN_TTL_S * 1000),
      refreshExpiresAt: new Date(now + REFRESH_TOKEN_TTL_S * 1000),
    });
    return {
      access_token: access,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_TTL_S,
      refresh_token: refresh,
      ...(scopes.length ? { scope: scopes.join(" ") } : {}),
    };
  }
}
