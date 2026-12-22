import type { UserRole, UserStatus } from '../../generated/prisma/client';

/** The authenticated principal attached to `req.user` by `JwtAuthGuard`. */
export interface AuthUser {
  id: string;
  /** Current role as stored in the database (not the possibly stale JWT claim). */
  role: UserRole;
  /** Current effective status (an expired suspension is already lifted). */
  status: UserStatus;
  /** Session id = refresh-token family id (the JWT `sid` claim). */
  sessionId: string;
  emailVerified: boolean;
  phoneVerified: boolean;
  /** A confirmed TOTP factor exists. */
  mfaEnabled: boolean;
}

/** Claims of the access token (HS256). */
export interface AccessTokenPayload {
  sub: string;
  role: UserRole;
  sid: string;
  iat?: number;
  exp?: number;
  iss?: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}
