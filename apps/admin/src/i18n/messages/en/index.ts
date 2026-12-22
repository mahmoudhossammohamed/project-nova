import { analytics, audit, settings } from './system';
import { actions, appeals, cases, rules, verification } from './moderation';
import { categories, comments, hashtags, videos } from './content';
import { dashboard, users } from './dashboard';
import { auth, common, errors, nav, noAccess, security, shell, validation } from './common';
import { enums } from './enums';

/** Source-of-truth catalogue; every UI string lives here. Other locales may be partial. */
export const en = {
  common,
  shell,
  nav,
  auth,
  noAccess,
  errors,
  validation,
  security,
  enums,
  dashboard,
  users,
  videos,
  comments,
  categories,
  hashtags,
  cases,
  rules,
  actions,
  appeals,
  verification,
  analytics,
  audit,
  settings,
};
