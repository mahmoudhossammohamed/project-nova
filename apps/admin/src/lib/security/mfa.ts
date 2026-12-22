/** Where staff manage their second factor; reachable by every staff role. */
export const SECURITY_PAGE = '/account/security';

/** Landing target (with an explanatory banner) when the API demands MFA enrolment. */
export const MFA_ENROLLMENT_HREF = `${SECURITY_PAGE}?reason=mfa-required`;

/** Error code the API answers (`403`) on permission-protected routes until a staff user enrols. */
export const MFA_ENROLLMENT_REQUIRED = 'MFA_ENROLLMENT_REQUIRED';

export const isMfaEnrollmentRequired = (error: { code: string }): boolean =>
  error.code === MFA_ENROLLMENT_REQUIRED;
