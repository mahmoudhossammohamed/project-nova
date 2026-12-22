import type { PrismaTx } from '../../database';
import { AuthTokenType, UserStatus } from '../../generated/prisma/client';

/** Only the first inbox owner may discard factors left by an unverified registrant. */
export async function claimUnverifiedAccount(
  tx: PrismaTx,
  userId: string,
  email: string,
  passwordHash: string,
): Promise<boolean> {
  const claimed = await tx.user.updateMany({
    where: { id: userId, email, emailVerifiedAt: null, status: { not: UserStatus.DELETED } },
    data: {
      emailVerifiedAt: new Date(),
      passwordHash,
      mfaEnabled: false,
      phoneEncrypted: null,
      phoneHash: null,
      phoneVerifiedAt: null,
    },
  });
  if (!claimed.count) return false;

  await tx.userMfa.deleteMany({ where: { userId } });
  await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
  await tx.phoneVerification.deleteMany({ where: { userId } });
  // A confirmation link sent to the previous registrant must not transfer the account back.
  await tx.authToken.deleteMany({
    where: { userId, type: AuthTokenType.EMAIL_CHANGE, usedAt: null },
  });
  await tx.user.updateMany({
    where: { id: userId, status: UserStatus.PENDING_VERIFICATION },
    data: { status: UserStatus.ACTIVE },
  });
  return true;
}
