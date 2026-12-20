import { ErrorCode } from '@nova/shared-contracts';
import type { Locale } from '../http/locale';

/** Default (generic) error messages per code, used when a response is localised (`Accept-Language: ar`). */
const AR: Partial<Record<string, string>> = {
  [ErrorCode.VALIDATION_FAILED]: 'البيانات المدخلة غير صالحة',
  [ErrorCode.UNAUTHORIZED]: 'يلزم تسجيل الدخول',
  [ErrorCode.FORBIDDEN]: 'لا تملك صلاحية الوصول إلى هذا المورد',
  [ErrorCode.NOT_FOUND]: 'المورد غير موجود',
  [ErrorCode.CONFLICT]: 'المورد موجود بالفعل',
  [ErrorCode.RATE_LIMITED]: 'طلبات كثيرة جدًا، يرجى المحاولة لاحقًا',
  [ErrorCode.INTERNAL_ERROR]: 'حدث خطأ غير متوقع',
  [ErrorCode.FEATURE_DISABLED]: 'هذه الميزة غير متاحة حاليًا',
  [ErrorCode.PAYLOAD_TOO_LARGE]: 'حجم الطلب كبير جدًا',
  [ErrorCode.UNSUPPORTED_MEDIA_TYPE]: 'نوع المحتوى غير مدعوم',
  [ErrorCode.INVALID_CREDENTIALS]: 'بيانات الدخول غير صحيحة',
  [ErrorCode.TOKEN_EXPIRED]: 'انتهت صلاحية الرمز',
  [ErrorCode.TOKEN_INVALID]: 'الرمز غير صالح',
  [ErrorCode.REFRESH_TOKEN_REUSED]: 'تم اكتشاف إعادة استخدام الرمز، يرجى تسجيل الدخول من جديد',
  [ErrorCode.EMAIL_TAKEN]: 'البريد الإلكتروني مستخدم بالفعل',
  [ErrorCode.USERNAME_TAKEN]: 'اسم المستخدم مستخدم بالفعل',
  [ErrorCode.EMAIL_NOT_VERIFIED]: 'يرجى تأكيد بريدك الإلكتروني أولًا',
  [ErrorCode.ACCOUNT_SUSPENDED]: 'الحساب موقوف مؤقتًا',
  [ErrorCode.ACCOUNT_BANNED]: 'الحساب محظور',
  [ErrorCode.ACCOUNT_PENDING_DELETION]: 'الحساب قيد الحذف',
  [ErrorCode.WEAK_PASSWORD]: 'كلمة المرور لا تستوفي الشروط',
  [ErrorCode.PRIVATE_ACCOUNT]: 'هذا الحساب خاص',
  [ErrorCode.USER_BLOCKED]: 'غير متاح بسبب الحظر',
  [ErrorCode.INSUFFICIENT_PERMISSIONS]: 'ليست لديك الصلاحيات الكافية',
};

/** Arabic default for a code when the client asked for `ar`; `undefined` keeps the English message. */
export function localizedDefaultMessage(code: string, locale: Locale): string | undefined {
  return locale === 'ar' ? AR[code] : undefined;
}
